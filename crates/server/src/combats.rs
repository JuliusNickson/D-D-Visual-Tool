//! Internal local-DM operations. Captured documents and audit data are private.
use crate::terrain::combat_terrain;
use combat_core::{
    skirmish::{
        combat::{
            Combat, CombatError, Command, DamageKind, Defenses, Dice, DoorChange, HealthChange,
            ObjectState, Participant, Snapshot, TerrainChange,
        },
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
    combat::CombatOutcome,
    profile::{parse_profile, ProfileId, ProfileKind, SavedProfile},
    skirmish::CombatantId,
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
    AlreadyAccepted(i32, Option<CombatOutcome>),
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
    pub outcome: Option<CombatOutcome>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub enum Action {
    Roll(Dice, Option<(EntityId, DamageKind)>),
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

pub(crate) fn wire_kind(kind: DamageKind) -> protocol::profile::DamageKind {
    use protocol::profile::DamageKind as Wire;
    match kind {
        DamageKind::Acid => Wire::Acid,
        DamageKind::Bludgeoning => Wire::Bludgeoning,
        DamageKind::Cold => Wire::Cold,
        DamageKind::Fire => Wire::Fire,
        DamageKind::Force => Wire::Force,
        DamageKind::Lightning => Wire::Lightning,
        DamageKind::Necrotic => Wire::Necrotic,
        DamageKind::Piercing => Wire::Piercing,
        DamageKind::Poison => Wire::Poison,
        DamageKind::Psychic => Wire::Psychic,
        DamageKind::Radiant => Wire::Radiant,
        DamageKind::Slashing => Wire::Slashing,
        DamageKind::Thunder => Wire::Thunder,
    }
}

impl Sources {
    pub(crate) fn build(&self, saved: Option<(i32, Snapshot)>) -> Result<Combat, Error> {
        let bad = StoreError::Unsupported;
        if self.map.revision < 1 || !(1..=MAX_COMBATANTS).contains(&self.roster.len()) {
            return Err(bad.into());
        }
        let template = parse_template(encode(&self.map.document)?.as_bytes())
            .map_err(|_| StoreError::Unsupported)?;
        let terrain = combat_terrain(&template).map_err(|_| StoreError::Unsupported)?;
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
            None => Combat::draft(terrain, roster).map_err(Error::Placement),
            Some((rev, state)) => {
                Combat::restore(terrain, roster, rev, state).map_err(|_| bad.into())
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
        outcome: None,
    })
}

pub(crate) fn restore(id: EncounterId, row: combats::Stored) -> Result<Saved, Error> {
    let sources: Sources =
        serde_json::from_str(&row.sources).map_err(|_| StoreError::Unsupported)?;
    let snapshot = serde_json::from_str(&row.state).map_err(|_| StoreError::Unsupported)?;
    let combat = sources.build(Some((row.revision, snapshot)))?;
    Ok(Saved {
        id,
        sources,
        combat,
        outcome: None,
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
    apply_with_dice(pool, id, request, expected, action, |sides| {
        rand::random_range(1..=sides)
    })
    .await
}

/// Split a stored event into its input and generated outcome. Older events contain only the input.
fn recorded(payload: &str) -> Result<(serde_json::Value, Option<CombatOutcome>), StoreError> {
    let bad = |_| StoreError::Unsupported;
    let mut event: serde_json::Value = serde_json::from_str(payload).map_err(bad)?;
    let outcome = event
        .as_object_mut()
        .ok_or(StoreError::Unsupported)?
        .remove("outcome");
    Ok((
        event,
        outcome
            .map(serde_json::from_value)
            .transpose()
            .map_err(bad)?,
    ))
}

pub const HISTORY_PAGE: i64 = 50;

pub struct Past {
    pub revision: i32,
    pub at: String,
    /// None for the creation event.
    pub action: Option<Action>,
    pub outcome: Option<CombatOutcome>,
}

/// The latest revision and accepted events below `before`, newest first.
pub async fn history(
    pool: &PgPool,
    id: EncounterId,
    before: i32,
) -> Result<(i32, Vec<Past>), StoreError> {
    let rows = combats::history(pool, id.0, before, HISTORY_PAGE).await?;
    let latest = rows.first().ok_or(StoreError::Missing)?.latest;
    let events = rows
        .into_iter()
        .map(|row| {
            let (mut input, outcome) = recorded(&row.payload)?;
            // The room identity stays in the private audit record.
            if let Some(fields) = input.as_object_mut() {
                fields.remove("guest");
            }
            let action = if row.revision == 1 {
                None
            } else {
                Some(serde_json::from_value(input).map_err(|_| StoreError::Unsupported)?)
            };
            Ok(Past {
                revision: row.revision,
                at: row.at,
                action,
                outcome,
            })
        })
        .collect::<Result<_, StoreError>>()?;
    Ok((latest, events))
}

/// The server supplies the draw function. Only invoke it after checking the locked history.
pub async fn apply_with_dice(
    pool: &PgPool,
    id: EncounterId,
    request: Uuid,
    expected: i32,
    action: Action,
    draw: impl FnMut(u8) -> u8,
) -> Result<Saved, Error> {
    let mut tx = pool.begin().await.map_err(StoreError::from)?;
    let row = combats::lock(&mut tx, id.0).await?;
    apply_locked(tx, row, id, request, expected, action, draw, None).await
}

#[derive(Serialize)]
pub(crate) struct GuestOrigin {
    pub room: Uuid,
    pub member: Uuid,
    pub sequence: u32,
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn apply_locked(
    mut tx: sqlx::Transaction<'_, sqlx::Postgres>,
    row: combats::Stored,
    id: EncounterId,
    request: Uuid,
    expected: i32,
    action: Action,
    draw: impl FnMut(u8) -> u8,
    guest: Option<GuestOrigin>,
) -> Result<Saved, Error> {
    let mut event = serde_json::to_value(&action).map_err(|_| StoreError::Unsupported)?;
    if let Some(origin) = &guest {
        event["guest"] = serde_json::to_value(origin).map_err(|_| StoreError::Unsupported)?;
    }
    if let Some((rev, prior)) = combats::accepted(&mut tx, id.0, request).await? {
        // Never compare generated output as input.
        let (prior, outcome) = recorded(&prior)?;
        if prior != event || (guest.is_none() && expected != rev - 1) {
            return Err(Error::RequestConflict);
        }
        return Err(Error::AlreadyAccepted(rev, outcome));
    }
    if row.revision != expected {
        return Err(StoreError::Stale.into());
    }
    let mut saved = restore(id, row)?;
    let combat = &mut saved.combat;
    let prior_ids: Vec<_> = combat.conditions().iter().map(|c| c.id).collect();
    match action {
        Action::Roll(dice, target) => {
            let roll = combat
                .roll(expected, dice, target, draw)
                .map_err(Error::Rejected)?;
            saved.outcome = Some(CombatOutcome::Roll {
                faces: roll.faces,
                total: roll.total,
                damage: roll.damage,
            });
            Ok(())
        }
        Action::Turn(cmd @ Command::Health(who, HealthChange::Override { hp, .. })) => {
            let before = combat
                .order()
                .iter()
                .find(|t| t.id == who)
                .ok_or(Error::Rejected(CombatError::Board(
                    combat_core::skirmish::SkirmishError::UnknownCombatant,
                )))?
                .hp;
            combat.apply(expected, cmd).map_err(Error::Rejected)?;
            saved.outcome = Some(CombatOutcome::OverrideHp {
                previous_hp: before.current,
                previous_temporary_hp: before.temporary,
                current_hp: hp.current,
                temporary_hp: hp.temporary,
            });
            Ok(())
        }
        Action::Turn(cmd @ Command::Door(DoorChange::Use { actor, .. })) => {
            let has_action = |c: &Combat| {
                let mut order = c.order().iter();
                order.any(|t| t.id == actor && t.resources.action)
            };
            let before = has_action(combat);
            combat.apply(expected, cmd).map_err(Error::Rejected)?;
            saved.outcome = Some(CombatOutcome::DoorUsed {
                action_spent: before && !has_action(combat),
            });
            Ok(())
        }
        Action::Turn(
            cmd @ Command::Terrain(
                TerrainChange::Damage(_, _) | TerrainChange::Break(_) | TerrainChange::Collapse(_),
            ),
        ) => {
            let before: Vec<_> = combat.unsupported().collect();
            let floors = combat.collapsed().clone();
            let damage = match &cmd {
                Command::Terrain(TerrainChange::Damage(id, _)) => Some(*id),
                _ => None,
            };
            let manual = matches!(cmd, Command::Terrain(TerrainChange::Collapse(_)));
            combat.apply(expected, cmd).map_err(Error::Rejected)?;
            if combat.collapsed().len() > floors.len() {
                let unsupported = combat
                    .unsupported()
                    .filter(|id| !before.contains(id))
                    .map(|id| CombatantId(id.0))
                    .collect();
                saved.outcome = Some(if manual {
                    CombatOutcome::FloorCollapsed { unsupported }
                } else {
                    let cells = combat
                        .collapsed()
                        .difference(&floors)
                        .map(|p| protocol::template::MapCell {
                            x: p.x,
                            y: p.y,
                            z: p.z,
                        })
                        .collect();
                    CombatOutcome::TriggeredCollapse { cells, unsupported }
                });
            } else if let Some(id) = damage {
                let state = combat.objects().iter().find(|o| o.id == id);
                saved.outcome = Some(CombatOutcome::ObjectDamaged {
                    remaining_hp: match state.map(|o| o.state) {
                        Some(ObjectState::Standing(Some(hp))) => hp.current,
                        _ => 0,
                    },
                });
            }
            Ok(())
        }
        Action::Turn(cmd) => combat.apply(expected, cmd),
        Action::Walk(actor, to) => combat.walk(expected, actor, to).map(|_| ()),
        Action::Fly(actor, to) => combat.fly(expected, actor, to).map(|_| ()),
    }
    .map_err(Error::Rejected)?;
    // Include automatic expiry and concentration cascades in the same event.
    let condition_ids: Vec<_> = prior_ids
        .into_iter()
        .filter(|id| !combat.conditions().iter().any(|c| c.id == *id))
        .map(|id| protocol::combat::ConditionId(id.0))
        .collect();
    if !condition_ids.is_empty() {
        saved.outcome = Some(CombatOutcome::ConditionsRemoved { condition_ids });
    }
    if let Some(outcome) = &saved.outcome {
        event["outcome"] = serde_json::to_value(outcome).map_err(|_| StoreError::Unsupported)?;
    }
    Write {
        id: id.0,
        request,
        state: encode(&combat.snapshot())?,
        event: encode(&event)?,
    }
    .advance(tx, expected)
    .await?;
    Ok(saved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use combat_core::skirmish::combat::{
        ConditionChange, ConditionKind, Door, DoorId, DoorState, Effect, Object, ObjectHp,
        ObjectId, Place, Terrain, MAX_CHANGED_DOORS, MAX_CHANGED_OBJECTS, MAX_COLLAPSED,
        MAX_CONDITIONS,
    };
    use grid_engine::surface::SurfaceGraph;

    #[test]
    fn a_fight_at_every_limit_fits_the_saved_state_budget() {
        let at = |x: usize| GridPosition {
            x: x as i32,
            y: 0,
            z: 0,
        };
        let id = |n: usize| Uuid::from_u128(u128::MAX - n as u128);
        let doors = (0..MAX_CHANGED_DOORS)
            .map(|n| Door::new(DoorId(id(n)), (at(100 + n), at(101 + n)), true))
            .collect();
        // Walls that are not doors, on squares that stay.
        let objects = (0..MAX_CHANGED_OBJECTS)
            .map(|n| {
                Object::new(
                    ObjectId(id(1000 + n)),
                    Place::Edge(at(n % 9), at(n % 9 + 1)),
                )
            })
            .collect();
        let hole = |n: usize| GridPosition {
            x: 10 + (n % 30) as i32,
            y: 10 + (n / 30) as i32,
            z: -4,
        };
        let holes = || (0..MAX_COLLAPSED).map(hole);
        let floors = (0..100 + MAX_CHANGED_DOORS).map(at).chain(holes());
        let graph = SurfaceGraph::new(floors, [], []).unwrap();
        let roster = (0..MAX_COMBATANTS)
            .map(|n| Participant {
                creature: Combatant {
                    id: EntityId(id(n)),
                    side: Side::Players,
                    size: Footprint::SINGLE,
                    position: at(n),
                    remaining_feet: 100,
                    remaining_flight_feet: 100,
                },
                initiative: 0,
                max_hp: 99_999,
                defenses: Defenses::default(),
            })
            .collect();
        let mut combat = Combat::draft(
            Terrain {
                graph,
                doors,
                objects,
            },
            roster,
        )
        .unwrap();
        let mut accept = |cmd| combat.apply(combat.revision(), cmd).unwrap();
        accept(Command::Start);
        for n in 0..MAX_COMBATANTS {
            accept(Command::Health(
                EntityId(id(n)),
                HealthChange::Damage(11_111),
            ));
        }
        for n in 0..MAX_CONDITIONS {
            // Every character of the note doubles in JSON.
            let note = format!("{n:02}{}", "\"".repeat(118));
            accept(Command::Condition(ConditionChange::Apply(Effect {
                kind: ConditionKind::Custom,
                target: EntityId(id(0)),
                source: Some(EntityId(id(1))),
                concentration: None,
                duration: None,
                note,
            })));
        }
        for n in 0..MAX_CHANGED_DOORS {
            accept(Command::Door(DoorChange::Set(
                DoorId(id(n)),
                DoorState::Locked,
            )));
        }
        for n in 0..MAX_CHANGED_OBJECTS {
            accept(Command::Terrain(TerrainChange::SetHp(
                ObjectId(id(1000 + n)),
                ObjectHp {
                    current: 99_999,
                    maximum: 99_999,
                },
            )));
        }
        // Linked cells reserve part of the same 256-square allowance.
        for n in 0..8 {
            accept(Command::Terrain(TerrainChange::Link(
                ObjectId(id(1000 + n)),
                holes().skip(n * 8).take(8).collect(),
            )));
        }
        accept(Command::Terrain(TerrainChange::Collapse(
            holes().skip(64).collect(),
        )));
        let state = encode(&combat.snapshot()).unwrap();
        // PostgreSQL measures jsonb text, which adds a space after separators.
        let size = state.len() + state.matches([',', ':']).count();
        assert!(size <= 65_536, "{size} bytes");
    }
}
