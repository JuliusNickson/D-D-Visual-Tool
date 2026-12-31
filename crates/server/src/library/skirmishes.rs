//! Opt-in movement for several saved profiles on a captured map. One transient skirmish per process.
use super::walks::{cell, input, intent, point, position, respond};
use super::*;
use crate::terrain::walking_graph;
use combat_core::{
    skirmish::{
        Change, Combatant, Displacement, Override, Reason, Ruling, Side, Skirmish, SkirmishError,
        StartError, MAX_COMBATANTS,
    },
    EntityId,
};
use grid_engine::surface::Footprint;
use protocol::{
    profile::{ProfileKind, SavedProfile},
    skirmish::{
        CombatantId, CombatantView, DisplacementAccepted, DisplacementPreview, DisplacementResult,
        ForceIntent, LoggedChange, MoveAccepted, MovePreview, MoveRange, OverrideAccepted,
        OverrideChange, OverrideEntry, OverrideIntent, SkirmishId, SkirmishView, StartSkirmish,
        TeleportIntent,
    },
    template::{Issue, MapTemplate},
};
use std::collections::{hash_map::Entry, HashMap};

const MAX_START_BYTES: usize = 16 * 1024;
/// Room for 200 characters written as JSON escapes.
const MAX_OVERRIDE_BYTES: usize = 4 * 1024;
const MAX_DISPLACEMENT_BYTES: usize = 1024;

pub(super) struct Session {
    id: SkirmishId,
    template_id: TemplateId,
    source_revision: i32,
    document: MapTemplate,
    /// Public profile details, in the same order as the skirmish roster.
    labels: Vec<Label>,
    state: Skirmish,
}

struct Label {
    name: String,
    kind: ProfileKind,
    emblem: protocol::profile::TokenEmblem,
    size_cells: u8,
    speed_feet: u32,
    flight_speed_feet: u32,
}

impl Session {
    fn combatants(&self) -> Vec<CombatantView> {
        self.state
            .combatants()
            .iter()
            .zip(&self.labels)
            .map(|(c, label)| CombatantView {
                id: CombatantId(c.id.0),
                name: label.name.clone(),
                kind: label.kind,
                emblem: label.emblem,
                size_cells: label.size_cells,
                position: cell(c.position),
                speed_feet: label.speed_feet,
                remaining_feet: c.remaining_feet,
                flight_speed_feet: label.flight_speed_feet,
                remaining_flight_feet: c.remaining_flight_feet,
            })
            .collect()
    }

    fn view(&self) -> SkirmishView {
        SkirmishView {
            id: self.id,
            revision: self.state.revision(),
            template_id: self.template_id,
            source_revision: self.source_revision,
            document: self.document.clone(),
            combatants: self.combatants(),
            overrides: self.state.overrides().iter().map(entry).collect(),
        }
    }
}

fn entry(logged: &Override) -> OverrideEntry {
    OverrideEntry {
        revision: logged.revision,
        combatant_id: CombatantId(logged.combatant.0),
        change: match logged.change {
            Change::Place { from, to } => LoggedChange::Place {
                from: cell(from),
                to: cell(to),
            },
            Change::Movement { from_feet, to_feet } => {
                LoggedChange::Movement { from_feet, to_feet }
            }
        },
        reason: logged.reason.as_str().into(),
    }
}

fn unprocessable(message: &str) -> Error {
    Error::new(Status::UNPROCESSABLE_ENTITY, Code::InvalidRequest, message)
}

pub(super) fn failure(e: SkirmishError) -> Error {
    match e {
        SkirmishError::UnknownCombatant => {
            Error::new(Status::NOT_FOUND, Code::NotFound, "Unknown combatant.")
        }
        SkirmishError::Stale => Error::new(
            Status::PRECONDITION_FAILED,
            Code::Conflict,
            "The skirmish changed. Refresh the current positions.",
        ),
        SkirmishError::Occupied => unprocessable("Another creature is in that space."),
        SkirmishError::Unreachable => {
            unprocessable("That destination is unreachable with the remaining movement.")
        }
        SkirmishError::Unsupported => {
            unprocessable("The creature does not fit on the floor there.")
        }
        SkirmishError::InvalidDisplacement => unprocessable("Choose a range of 1–1000 ft or a unit push direction and a 5–1000 ft distance in 5 ft steps."),
        SkirmishError::OutOfRange => unprocessable("That square is beyond the teleport range."),
        SkirmishError::OutsideMap => unprocessable("Aim at a square inside the map."),
        SkirmishError::BlockedPush => unprocessable("The first square of the push is blocked."),
        SkirmishError::TooManyFeet => unprocessable("Movement left must be 0–1000 ft."),
        SkirmishError::Unchanged => unprocessable("That would not change anything."),
        SkirmishError::LogFull => {
            unprocessable("The override log is full. Start a new skirmish to make more.")
        }
        SkirmishError::RevisionExhausted => Error::new(
            Status::SERVICE_UNAVAILABLE,
            Code::Unavailable,
            "This skirmish cannot continue. Start a new one.",
        ),
    }
}

/// Name the placement at fault so the DM can fix it.
pub(super) fn misplaced(e: StartError) -> Error {
    let (index, problem, message) = match e {
        StartError::InvalidRoster => return Error::bad(),
        StartError::Unsupported(i) => (
            i,
            Problem::MissingSurface,
            "A combatant does not fit on the floor there.",
        ),
        StartError::Overlapping(i) => {
            (i, Problem::Occupied, "Two combatants share the same space.")
        }
    };
    let mut error = unprocessable(message);
    error.1.issues.push(Issue {
        path: format!("combatants[{index}].at"),
        problem,
    });
    error
}

fn changed(message: &str) -> Error {
    Error::new(Status::CONFLICT, Code::Conflict, message)
}

pub(super) async fn start(
    State((db, editor)): State<(Option<PgPool>, Editor)>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    let id = TemplateId(Uuid::parse_str(&raw).map_err(|_| Error::bad())?);
    let body: StartSkirmish = input(req, MAX_START_BYTES).await?;
    if body.expected_revision < 1
        || !(1..=MAX_COMBATANTS).contains(&body.combatants.len())
        || body.combatants.iter().any(|c| c.profile_revision < 1)
    {
        return Err(Error::bad());
    }
    let pool = db.as_ref().ok_or(StoreError::Unavailable)?;
    let map = templates::get(pool, id).await?;
    if map.revision != body.expected_revision {
        return Err(changed("This map changed. Reload it before starting."));
    }
    // Several combatants often share one profile. Read each profile once.
    let mut sources: HashMap<Uuid, SavedProfile> = HashMap::new();
    let mut labels = Vec::new();
    let mut roster = Vec::new();
    for placement in &body.combatants {
        let source = match sources.entry(placement.profile_id.0) {
            Entry::Occupied(known) => known.into_mut(),
            Entry::Vacant(slot) => slot.insert(
                persistence::profiles::get(pool, placement.profile_id)
                    .await
                    .map_err(profiles::failure)?,
            ),
        };
        if source.revision != placement.profile_revision {
            return Err(changed("A profile changed. Reload it before starting."));
        }
        let profile = &source.document;
        let speed_feet = u32::from(profile.speeds.walk);
        let flight_speed_feet = u32::from(profile.speeds.fly);
        roster.push(Combatant {
            id: EntityId(Uuid::new_v4()),
            side: match profile.kind {
                ProfileKind::Player => Side::Players,
                ProfileKind::Enemy => Side::Enemies,
            },
            size: Footprint::square(profile.size_cells).ok_or_else(Error::bad)?,
            position: position(placement.at),
            remaining_feet: speed_feet,
            remaining_flight_feet: flight_speed_feet,
        });
        labels.push(Label {
            name: profile.name.clone(),
            kind: profile.kind,
            emblem: profile.emblem,
            size_cells: profile.size_cells,
            speed_feet,
            flight_speed_feet,
        });
    }
    // Storage returns the document alone. Validate it again to recover its walking geometry.
    let bytes = serde_json::to_vec(&map.document).map_err(|_| StoreError::Unsupported)?;
    let template = parse_template(&bytes).map_err(|_| StoreError::Unsupported)?;
    let terrain = walking_graph(&template).map_err(|_| StoreError::Unsupported)?;
    let session = Session {
        id: SkirmishId(Uuid::new_v4()),
        template_id: map.id,
        source_revision: map.revision,
        document: map.document,
        labels,
        state: Skirmish::start(terrain, roster).map_err(misplaced)?,
    };
    let view = session.view();
    *editor.skirmish.lock().await = Some(session);
    Ok(respond(Status::CREATED, view.revision, view))
}

fn current<'a>(slot: &'a mut Option<Session>, raw: &str) -> Result<&'a mut Session, Error> {
    let id = SkirmishId(Uuid::parse_str(raw).map_err(|_| Error::bad())?);
    slot.as_mut().filter(|s| s.id == id).ok_or_else(|| {
        Error::new(
            Status::NOT_FOUND,
            Code::NotFound,
            "This skirmish expired or was replaced.",
        )
    })
}

fn combatant(raw: &str) -> Result<EntityId, Error> {
    Uuid::parse_str(raw).map(EntityId).map_err(|_| Error::bad())
}

pub(super) async fn read(
    State(editor): State<Editor>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::GET {
        return Err(Error::method());
    }
    let mut slot = editor.skirmish.lock().await;
    let view = current(&mut slot, &raw)?.view();
    Ok(respond(Status::OK, view.revision, view))
}

#[derive(Clone, Copy)]
enum Travel {
    Walk,
    Flight,
}

#[derive(Clone, Copy)]
enum Effect {
    Teleport,
    Force,
}

#[derive(Clone, Copy)]
enum Operation {
    Preview,
    Commit,
}

pub(super) fn combatant_routes() -> Router<Editor> {
    // The URL selects the rule and whether it can mutate. Neither is read from the body.
    let travel = |mode| {
        Router::new()
            .route("/range", any(range))
            .route("/preview", any(preview))
            .route("/move", any(commit))
            .layer(axum::Extension(mode))
    };
    let effect = |kind, op| any(displace).layer(axum::Extension((kind, op)));
    travel(Travel::Walk)
        .nest("/flight", travel(Travel::Flight))
        .route(
            "/teleport/preview",
            effect(Effect::Teleport, Operation::Preview),
        )
        .route("/teleport", effect(Effect::Teleport, Operation::Commit))
        .route("/force/preview", effect(Effect::Force, Operation::Preview))
        .route("/force", effect(Effect::Force, Operation::Commit))
        .route("/override", any(overrule))
}

async fn displace(
    State(editor): State<Editor>,
    Path((raw, who)): Path<(String, String)>,
    axum::Extension((kind, op)): axum::Extension<(Effect, Operation)>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::POST {
        return Err(Error::method());
    }
    let who = combatant(&who)?;
    let expected = revision(req.headers())?;
    let effect = match kind {
        Effect::Teleport => {
            let TeleportIntent {
                destination,
                range_feet,
            } = input(req, MAX_DISPLACEMENT_BYTES).await?;
            Displacement::Teleport {
                destination: position(destination),
                range_feet,
            }
        }
        Effect::Force => {
            let ForceIntent {
                dx,
                dy,
                distance_feet,
            } = input(req, MAX_DISPLACEMENT_BYTES).await?;
            Displacement::Force {
                dx,
                dy,
                distance_feet,
            }
        }
    };
    let mut slot = editor.skirmish.lock().await;
    let session = current(&mut slot, &raw)?;
    let outcome = match op {
        Operation::Preview => session.state.preview_displacement(expected, who, effect),
        Operation::Commit => session.state.displace(expected, who, effect),
    }
    .map_err(failure)?;
    let result = DisplacementResult {
        path: outcome.path.into_iter().map(cell).collect(),
        distance_feet: outcome.distance_feet,
        stopped_early: outcome.stopped_early,
    };
    let revision = session.state.revision();
    Ok(match op {
        Operation::Preview => respond(
            Status::OK,
            revision,
            DisplacementPreview { revision, result },
        ),
        Operation::Commit => respond(
            Status::OK,
            revision,
            DisplacementAccepted {
                revision,
                result,
                combatants: session.combatants(),
            },
        ),
    })
}

async fn range(
    axum::Extension(mode): axum::Extension<Travel>,
    State(editor): State<Editor>,
    Path((raw, who)): Path<(String, String)>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::GET {
        return Err(Error::method());
    }
    let who = combatant(&who)?;
    let mut slot = editor.skirmish.lock().await;
    let state = &current(&mut slot, &raw)?.state;
    let routes = match mode {
        Travel::Walk => state.range(who),
        Travel::Flight => state.flight_range(who),
    }
    .map_err(failure)?;
    let view = MoveRange {
        revision: state.revision(),
        reachable: routes.reachable().map(point).collect(),
        passing: routes.passing().map(point).collect(),
    };
    Ok(respond(Status::OK, view.revision, view))
}

async fn preview(
    axum::Extension(mode): axum::Extension<Travel>,
    State(editor): State<Editor>,
    Path((raw, who)): Path<(String, String)>,
    req: Request,
) -> Result<Response, Error> {
    let who = combatant(&who)?;
    let (revision, to) = intent(req).await?;
    let mut slot = editor.skirmish.lock().await;
    let state = &current(&mut slot, &raw)?.state;
    let path = match mode {
        Travel::Walk => state.preview(revision, who, to),
        Travel::Flight => state.preview_flight(revision, who, to),
    }
    .map_err(failure)?;
    let path = path.into_iter().map(point).collect();
    Ok(respond(
        Status::OK,
        revision,
        MovePreview { revision, path },
    ))
}

async fn commit(
    axum::Extension(mode): axum::Extension<Travel>,
    State(editor): State<Editor>,
    Path((raw, who)): Path<(String, String)>,
    req: Request,
) -> Result<Response, Error> {
    let who = combatant(&who)?;
    let (expected, to) = intent(req).await?;
    let mut slot = editor.skirmish.lock().await;
    let session = current(&mut slot, &raw)?;
    let path = match mode {
        Travel::Walk => session.state.walk(expected, who, to),
        Travel::Flight => session.state.fly(expected, who, to),
    }
    .map_err(failure)?;
    let accepted = MoveAccepted {
        revision: session.state.revision(),
        path: path.into_iter().map(point).collect(),
        combatants: session.combatants(),
    };
    Ok(respond(Status::OK, accepted.revision, accepted))
}

/// The DM sets the movement rules aside for one creature and says why.
pub(super) async fn overrule(
    State(editor): State<Editor>,
    Path((raw, who)): Path<(String, String)>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::POST {
        return Err(Error::method());
    }
    let who = combatant(&who)?;
    let expected = revision(req.headers())?;
    let OverrideIntent { change, reason } = input(req, MAX_OVERRIDE_BYTES).await?;
    let reason = Reason::new(&reason)
        .ok_or_else(|| unprocessable("Give a reason of 1–200 characters on one line."))?;
    let ruling = match change {
        OverrideChange::Place { at } => Ruling::Place(position(at)),
        OverrideChange::Movement { remaining_feet } => Ruling::Movement(remaining_feet),
    };
    let mut slot = editor.skirmish.lock().await;
    let session = current(&mut slot, &raw)?;
    let entry = session
        .state
        .overrule(expected, who, ruling, reason)
        .map(entry)
        .map_err(failure)?;
    let accepted = OverrideAccepted {
        revision: entry.revision,
        entry,
        combatants: session.combatants(),
    };
    Ok(respond(Status::OK, accepted.revision, accepted))
}
