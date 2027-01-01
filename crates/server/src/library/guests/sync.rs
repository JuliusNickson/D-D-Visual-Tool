//! One cursor per membership, shared by all reconnects and tabs.
use super::*;
use crate::combats::{self as saved, GuestOrigin};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use protocol::combat::CombatCommand;
use tokio::time::timeout;

#[derive(Default)]
pub(super) struct Cursor {
    revision: i32,
    sequence: u32,
    fingerprint: Option<DigestKey>,
}

impl Cursor {
    fn observe(&mut self, revision: i32, view: AudienceCombatView) -> Result<GuestUpdate, Denial> {
        // A slow read must never roll a different tab back.
        if revision < self.revision {
            return Err(DENIED);
        }
        let digest: DigestKey =
            Sha256::digest(serde_json::to_vec(&view).map_err(|_| DENIED)?).into();
        if self.fingerprint != Some(digest) {
            self.sequence = self.sequence.checked_add(1).ok_or(DENIED)?;
            self.fingerprint = Some(digest);
        }
        self.revision = revision;
        Ok(GuestUpdate {
            sequence: self.sequence,
            view,
        })
    }
}

impl Rooms {
    async fn authorized_fight(&self, id: Uuid, token: &str) -> Result<EncounterId, Denial> {
        let registry = self.registry.lock().await;
        let room = registry.rooms.get(&id).ok_or(DENIED)?;
        room.lookup(token, true, Instant::now())?;
        Ok(room.fight)
    }

    async fn refresh(&self, id: Uuid, token: &str) -> Result<Option<GuestUpdate>, Denial> {
        let fight = self.authorized_fight(id, token).await?;
        let saved = saved::load(&self.db, fight).await.map_err(|_| DENIED)?;
        let revision = saved.combat.revision();
        let full = combats::view(saved);
        let mut registry = self.registry.lock().await;
        let room = registry.rooms.get_mut(&id).ok_or(DENIED)?;
        let member = room.lookup(token, true, Instant::now())?;
        let grant = room.grants.get_mut(&member).ok_or(DENIED)?;
        if revision < grant.stream.revision {
            return Ok(None);
        }
        let Projection::Audience(view) =
            room.permissions.project(member, full).map_err(|_| DENIED)?
        else {
            return Err(DENIED);
        };
        grant.stream.observe(revision, *view).map(Some)
    }
}

pub(super) async fn upgrade(
    State(state): State<Rooms>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response, Denial> {
    if !headers.contains_key(header::ORIGIN) {
        return Err(DENIED);
    }
    let permit = state
        .sockets
        .clone()
        .try_acquire_owned()
        .map_err(|_| Status::TOO_MANY_REQUESTS)?;
    Ok(ws
        .max_frame_size(512)
        .max_message_size(512)
        .on_upgrade(move |socket| async move {
            let _permit = permit;
            let _ = serve(socket, state, id).await;
        }))
}

async fn serve(mut socket: WebSocket, state: Rooms, id: Uuid) -> Option<()> {
    let Message::Text(input) = timeout(Duration::from_secs(5), socket.recv())
        .await
        .ok()??
        .ok()?
    else {
        return None;
    };
    let auth: GuestSubscribe = serde_json::from_str(&input).ok()?;
    if auth.session.len() != 64 {
        return None;
    }
    let mut last = 0;
    let mut tick = tokio::time::interval(Duration::from_secs(1));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            // Subscription is server-to-client after the first frame.
            _ = socket.recv() => return None,
            _=tick.tick()=>{}
        }
        let Some(update) = timeout(Duration::from_secs(5), state.refresh(id, &auth.session))
            .await
            .ok()?
            .ok()?
        else {
            continue;
        };
        if update.sequence == last {
            continue;
        }
        last = update.sequence;
        let message = Message::Text(serde_json::to_string(&update).ok()?.into());
        timeout(Duration::from_secs(3), socket.send(message))
            .await
            .ok()?
            .ok()?;
    }
}

pub(super) async fn command(
    State(state): State<Rooms>,
    Path(id): Path<Uuid>,
    req: Request,
) -> Result<Status, Denial> {
    let token = bearer(&req)?.to_owned();
    let intent: GuestIntent = walks::input(req, 1024).await.map_err(|_| DENIED)?;
    if intent.request_id.is_nil() || intent.expected_sequence == 0 {
        return Err(DENIED);
    }
    timeout(Duration::from_secs(5), execute(state, id, token, intent))
        .await
        .map_err(|_| Status::SERVICE_UNAVAILABLE)?
}

async fn execute(
    state: Rooms,
    id: Uuid,
    token: String,
    intent: GuestIntent,
) -> Result<Status, Denial> {
    let fight = state.authorized_fight(id, &token).await?;
    let cmd = match intent.command {
        GuestAction::Spend {
            combatant_id,
            resource,
        } => CombatCommand::Spend {
            combatant_id,
            resource,
        },
        GuestAction::EndTurn { combatant_id } => CombatCommand::EndTurn { combatant_id },
    };
    // Lock the same row as DM commands before entering the short membership critical section.
    let mut tx = state.db.begin().await.map_err(|_| DENIED)?;
    let row = persistence::combats::lock(&mut tx, fight.0)
        .await
        .map_err(|_| DENIED)?;
    let full = combats::view(saved::restore(fight, row.clone()).map_err(|_| DENIED)?);
    let mut registry = state.registry.lock().await;
    let room = registry.rooms.get_mut(&id).ok_or(DENIED)?;
    let member = room.lookup(&token, true, Instant::now())?;
    room.permissions
        .check_command(member, &full, &cmd)
        .map_err(|_| DENIED)?;
    let Projection::Audience(view) = room.permissions.project(member, full).map_err(|_| DENIED)?
    else {
        return Err(DENIED);
    };
    let cursor = &mut room.grants.get_mut(&member).ok_or(DENIED)?.stream;
    if cursor.sequence == 0 {
        return Err(Status::CONFLICT);
    }
    let update = cursor.observe(row.revision, *view)?;
    // A stale request may look up an existing receipt, but cannot commit a new event.
    let expected = if update.sequence == intent.expected_sequence {
        row.revision
    } else {
        0
    };
    let mut hash = Sha256::new();
    for part in [id, member, intent.request_id] {
        hash.update(part.as_bytes());
    }
    let request = Uuid::from_slice(&hash.finalize()[..16]).map_err(|_| DENIED)?;
    let origin = GuestOrigin {
        room: id,
        member,
        sequence: intent.expected_sequence,
    };
    let result = saved::apply_locked(
        tx,
        row,
        fight,
        request,
        expected,
        combats::action(cmd),
        |sides| rand::random_range(1..=sides),
        Some(origin),
    )
    .await;
    drop(registry);
    match result {
        Ok(_) | Err(saved::Error::AlreadyAccepted(..)) => Ok(Status::NO_CONTENT),
        _ => Err(Status::CONFLICT),
    }
}
