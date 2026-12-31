//! Internal local-DM operations. Captured documents and audit data are private.
use crate::terrain::walking_graph;
use combat_core::{
    skirmish::{
        combat::{Combat, CombatError, Command, DamageKind, Defenses, Participant, Snapshot},
        Combatant, Side, StartError, MAX_COMBATANTS,
    },
    EncounterId, EntityId,
};
use grid_engine::{surface::Footprint, GridPosition};
use persistence::{
    combats::{self, Write},
    profiles,
    templates::{self, StoreError},
};
use protocol::{
    profile::{parse_profile, ProfileId, ProfileKind, SavedProfile},
    template::{parse_template, SavedTemplate, TemplateId},
};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug)]
pub enum Error {
    Storage(StoreError),
    Placement(StartError),
    Rejected(CombatError),
    RequestConflict,
    AlreadyAccepted(i32),
    AlreadyCreated(EncounterId),
}

impl From<StoreError> for Error {
    fn from(e: StoreError) -> Self {
        Self::Storage(e)
    }
}

#[derive(Clone, Copy)]
pub struct Placement {
    pub profile: ProfileId,
    pub revision: i32,
    pub at: GridPosition,
    pub initiative: i32,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Member {
    pub id: EntityId,
    pub profile: SavedProfile,
    pub start: GridPosition,
    pub initiative: i32,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Sources {
    pub map: SavedTemplate,
    pub roster: Vec<Member>,
}

pub struct Saved {
    pub id: EncounterId,
    pub sources: Sources,
    pub combat: Combat,
}

#[derive(Debug, Serialize, Clone)]
pub enum Action {
    Turn(Command),
    Walk(EntityId, GridPosition),
    Fly(EntityId, GridPosition),
}

fn encode(value: &impl Serialize) -> Result<String, StoreError> {
    serde_json::to_string(value).map_err(|_| StoreError::Unsupported)
}

pub(crate) fn damage_kind(kind: protocol::profile::DamageKind) -> DamageKind {
    use protocol::profile::DamageKind as Wire;
    match kind {
        Wire::Acid => DamageKind::Acid,
        Wire::Bludgeoning => DamageKind::Bludgeoning,
        Wire::Cold => DamageKind::Cold,
        Wire::Fire => DamageKind::Fire,
        Wire::Force => DamageKind::Force,
        Wire::Lightning => DamageKind::Lightning,
        Wire::Necrotic => DamageKind::Necrotic,
        Wire::Piercing => DamageKind::Piercing,
        Wire::Poison => DamageKind::Poison,
        Wire::Psychic => DamageKind::Psychic,
        Wire::Radiant => DamageKind::Radiant,
        Wire::Slashing => DamageKind::Slashing,
        Wire::Thunder => DamageKind::Thunder,
    }
}

impl Sources {
    fn build(&self, saved: Option<(i32, Snapshot)>) -> Result<Combat, Error> {
        let bad = StoreError::Unsupported;
        if self.map.revision < 1 || !(1..=MAX_COMBATANTS).contains(&self.roster.len()) {
            return Err(bad.into());
        }
        let template = parse_template(encode(&self.map.document)?.as_bytes())
            .map_err(|_| StoreError::Unsupported)?;
        let graph = walking_graph(&template).map_err(|_| StoreError::Unsupported)?;
        let mut roster = Vec::with_capacity(self.roster.len());
        for member in &self.roster {
            let p = &member.profile.document;
            if member.profile.revision < 1 || parse_profile(encode(p)?.as_bytes()).is_err() {
                return Err(StoreError::Unsupported.into());
            }
            let c = Combatant {
                id: member.id,
                position: member.start,
                side: match p.kind {
                    ProfileKind::Enemy => Side::Enemies,
                    ProfileKind::Player => Side::Players,
                },
                size: Footprint::square(p.size_cells).ok_or(StoreError::Unsupported)?,
                remaining_feet: p.speeds.walk.into(),
                remaining_flight_feet: p.speeds.fly.into(),
            };
            roster.push(Participant {
                creature: c,
                initiative: member.initiative,
                max_hp: p.max_hp,
                defenses: Defenses {
                    resistances: p.resistances.iter().copied().map(damage_kind).collect(),
                    immunities: p.immunities.iter().copied().map(damage_kind).collect(),
                    vulnerabilities: p.vulnerabilities.iter().copied().map(damage_kind).collect(),
                },
            });
        }
        match saved {
            None => Combat::draft(graph, roster).map_err(Error::Placement),
            Some((rev, state)) => {
                Combat::restore(graph, roster, rev, state).map_err(|_| bad.into())
            }
        }
    }
}

pub async fn create(
    pool: &PgPool,
    request: Uuid,
    map_id: TemplateId,
    revision: i32,
    placements: &[Placement],
) -> Result<Saved, Error> {
    if !(1..=MAX_COMBATANTS).contains(&placements.len()) {
        return Err(Error::Placement(StartError::InvalidRoster));
    }
    let mut tx = pool.begin().await.map_err(StoreError::from)?;
    if let Some(id) = combats::created(&mut tx, request).await? {
        return Err(Error::AlreadyCreated(EncounterId(id)));
    }
    let map = templates::capture(&mut tx, map_id).await?;
    if map.revision != revision {
        return Err(StoreError::Stale.into());
    }
    let mut roster = Vec::with_capacity(placements.len());
    for p in placements {
        let profile = profiles::capture(&mut tx, p.profile).await?;
        if profile.revision != p.revision {
            return Err(StoreError::Stale.into());
        }
        roster.push(Member {
            id: EntityId(Uuid::new_v4()),
            profile,
            start: p.at,
            initiative: p.initiative,
        });
    }
    let sources = Sources { map, roster };
    let combat = sources.build(None)?;
    let id = EncounterId(Uuid::new_v4());
    let committed = Write {
        id: id.0,
        request,
        state: encode(&combat.snapshot())?,
        event: encode(&serde_json::json!({"created":true}))?,
    }
    .create(tx, encode(&sources)?)
    .await?;
    if committed != id.0 {
        return Err(Error::AlreadyCreated(EncounterId(committed)));
    }
    Ok(Saved {
        id,
        sources,
        combat,
    })
}

fn restore(id: EncounterId, row: combats::Stored) -> Result<Saved, Error> {
    let sources: Sources =
        serde_json::from_str(&row.sources).map_err(|_| StoreError::Unsupported)?;
    let snapshot = serde_json::from_str(&row.state).map_err(|_| StoreError::Unsupported)?;
    let combat = sources.build(Some((row.revision, snapshot)))?;
    Ok(Saved {
        id,
        sources,
        combat,
    })
}

pub async fn load(pool: &PgPool, id: EncounterId) -> Result<Saved, Error> {
    restore(id, combats::get(pool, id.0).await?)
}

pub async fn apply(
    pool: &PgPool,
    id: EncounterId,
    request: Uuid,
    expected: i32,
    action: Action,
) -> Result<Saved, Error> {
    let mut tx = pool.begin().await.map_err(StoreError::from)?;
    let row = combats::lock(&mut tx, id.0).await?;
    let event = encode(&action)?;
    if let Some((rev, same)) = combats::accepted(&mut tx, id.0, request, &event).await? {
        if !same || expected != rev - 1 {
            return Err(Error::RequestConflict);
        }
        return Err(Error::AlreadyAccepted(rev));
    }
    if row.revision != expected {
        return Err(StoreError::Stale.into());
    }
    let mut saved = restore(id, row)?;
    let combat = &mut saved.combat;
    match action {
        Action::Turn(cmd) => combat.apply(expected, cmd),
        Action::Walk(actor, to) => combat.walk(expected, actor, to).map(|_| ()),
        Action::Fly(actor, to) => combat.fly(expected, actor, to).map(|_| ()),
    }
    .map_err(Error::Rejected)?;
    Write {
        id: id.0,
        request,
        state: encode(&combat.snapshot())?,
        event,
    }
    .advance(tx, expected)
    .await?;
    Ok(saved)
}
