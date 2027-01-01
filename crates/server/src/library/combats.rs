//! Local DM projection. Never serialize the stored sources or raw audit rows.
use super::{
    walks::{cell, input, position, respond},
    *,
};
use crate::combats::{self, Action, Error as Failure, Saved};
use combat_core::{
    skirmish::{
        combat::{
            CombatError, Command, DamageComponent, Decision, Dice, HealthChange, HitPoints, Phase,
            Resource,
        },
        MAX_COMBATANTS,
    },
    EncounterId, EntityId,
};
use protocol::{
    combat::*,
    skirmish::{CombatantId, CombatantView},
    template::{MapCell, MapItemId},
};

mod breakage;
mod conditions;
mod doors;

fn down_status(decision: Decision) -> DownStatus {
    match decision {
        Decision::Pending => DownStatus::Pending,
        Decision::Unconscious => DownStatus::Unconscious,
        Decision::Defeated => DownStatus::Defeated,
    }
}

pub(crate) fn view(saved: Saved) -> CombatView {
    let Saved {
        id,
        combat,
        mut sources,
        ..
    } = saved;
    let locked_doors = doors::project(combat.doors(), &mut sources.map.document);
    let terrain = breakage::project(&combat, &mut sources.map.document);
    let combatants = combat
        .board()
        .combatants()
        .iter()
        .zip(sources.roster)
        .map(|(c, m)| {
            let profile = m.profile.document;
            let blocked = combat.immobilized(c.id);
            CombatantView {
                id: CombatantId(c.id.0),
                name: profile.name,
                kind: profile.kind,
                emblem: profile.emblem,
                size_cells: profile.size_cells,
                position: cell(c.position),
                speed_feet: if blocked {
                    0
                } else {
                    profile.speeds.walk.into()
                },
                remaining_feet: if blocked { 0 } else { c.remaining_feet },
                flight_speed_feet: if blocked {
                    0
                } else {
                    profile.speeds.fly.into()
                },
                remaining_flight_feet: if blocked { 0 } else { c.remaining_flight_feet },
            }
        })
        .collect();
    let order = combat
        .order()
        .iter()
        .map(|t| CombatTurn {
            combatant_id: CombatantId(t.id.0),
            initiative: t.initiative,
            current_hp: t.hp.current,
            maximum_hp: t.max_hp,
            temporary_hp: t.hp.temporary,
            down_status: t.hp.is_defeated().then_some(down_status(t.decision)),
            action: t.resources.action,
            bonus_action: t.resources.bonus_action,
            reaction: t.resources.reaction,
            interaction: t.resources.interaction,
        })
        .collect();
    CombatView {
        conditions: combat.conditions().iter().map(conditions::active).collect(),
        id: CombatId(id.0),
        revision: combat.revision(),
        template_id: sources.map.id,
        source_revision: sources.map.revision,
        document: sources.map.document,
        locked_doors,
        terrain,
        combatants,
        order,
        round: combat.round(),
        current: combat.current().map(|id| CombatantId(id.0)),
        phase: match combat.phase() {
            Phase::Draft => CombatPhase::Draft,
            Phase::Active => CombatPhase::Active,
            Phase::Paused => CombatPhase::Paused,
            Phase::Completed => CombatPhase::Completed,
        },
    }
}

fn receipt(status: Status, accepted_revision: i32, mut saved: Saved) -> Response {
    let outcome = saved.outcome.take();
    let combat = view(saved);
    respond(
        status,
        combat.revision,
        CombatReceipt {
            revision: combat.revision,
            accepted_revision,
            outcome,
            combat,
        },
    )
}

fn conflict() -> Error {
    Error::new(
        Status::CONFLICT,
        Code::Conflict,
        "This request ID was already used with different input.",
    )
}
pub(super) fn unavailable() -> Error {
    Error::new(
        Status::SERVICE_UNAVAILABLE,
        Code::Unavailable,
        "Saved combat is unavailable.",
    )
}
pub(super) fn rejected(message: &'static str) -> Error {
    Error::new(Status::UNPROCESSABLE_ENTITY, Code::InvalidRequest, message)
}
pub(super) fn failure(e: Failure) -> Error {
    match e {
        Failure::Storage(StoreError::Missing) => Error::new(
            Status::NOT_FOUND,
            Code::NotFound,
            "Combat or source unavailable.",
        ),
        Failure::Storage(StoreError::Stale) => Error::new(
            Status::PRECONDITION_FAILED,
            Code::Conflict,
            "Combat changed. Reload it before trying again.",
        ),
        Failure::Storage(StoreError::Unavailable | StoreError::Unsupported) => unavailable(),
        Failure::Placement(e) => skirmishes::misplaced(e),
        Failure::Rejected(e) => match e {
            CombatError::InvalidCondition => rejected("Check condition, source, concentration, duration, note or duplicate. Limit 64 per fight."),
            CombatError::UnknownObject => Error::new(
                Status::NOT_FOUND,
                Code::NotFound,
                "No breakable object with that ID on this map.",
            ),
            CombatError::ObjectBroken => rejected("That object is already broken or gone."),
            CombatError::InvalidObjectHp => {
                rejected("Set object HP to 1–99,999, with current HP no higher than its maximum.")
            }
            CombatError::NoObjectHp => rejected("Set this object’s HP first, or break it directly."),
            CombatError::TooManyObjects => {
                rejected("Limit of 128 objects with HP or broken per fight.")
            }
            CombatError::InvalidTrigger => rejected("Check the link. Use up to 8 supports and 64 distinct squares. Unlink overlapping floors or threatened supports first."),
            CombatError::InvalidCollapse => {
                rejected("Choose one or more different squares that still have a floor.")
            }
            CombatError::StairLanding => {
                rejected("The squares at either end of a stair or ramp cannot collapse.")
            }
            CombatError::LastFloor => rejected("Leave at least one square of floor."),
            CombatError::TooManyCollapsed => {
                rejected("Limit of 256 collapsed squares per fight.")
            }
            CombatError::NoFloor => {
                rejected("This creature lost its floor. Choose where it lands first.")
            }
            CombatError::StillSupported => rejected("This creature is standing on a floor."),
            CombatError::UnknownDoor => Error::new(
                Status::NOT_FOUND,
                Code::NotFound,
                "Door not found on this map.",
            ),
            CombatError::DoorOutOfReach => rejected("Move next to the door first."),
            CombatError::DoorLocked => rejected("The door is locked. The DM can unlock it."),
            CombatError::DoorUnchanged => rejected("The door is already in that state."),
            CombatError::DoorObstructed => rejected("A creature is standing in the doorway."),
            CombatError::TooManyDoors => {
                rejected("Limit of 128 changed doors per fight. Return another door to its original state.")
            }
            CombatError::Immobilized => rejected("Grappled or stunned creatures cannot walk or fly."),
            CombatError::InvalidDecision => {
                rejected("Choose a different outcome for a creature at zero HP.")
            }
            CombatError::InvalidReason => rejected("Give a one-line reason of 1–200 characters."),
            CombatError::InvalidDice => rejected("Invalid dice count, sides or bonus."),
            CombatError::InvalidAmount => rejected("Invalid hit point amount."),
            CombatError::UnchangedHp => rejected("Hit points would be unchanged."),
            CombatError::WrongPhase => {
                rejected("This command is unavailable in the current combat phase.")
            }
            CombatError::NotCurrentTurn => rejected("It is another combatant’s turn."),
            CombatError::AlreadySpent => rejected("This resource has already been spent."),
            CombatError::RoundExhausted => unavailable(),
            CombatError::Board(e) => skirmishes::failure(e),
        },
        Failure::RequestConflict | Failure::AlreadyAccepted(..) | Failure::AlreadyCreated(_) => {
            conflict()
        }
    }
}

pub(super) async fn create(
    State(db): State<Option<PgPool>>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    let template = TemplateId(Uuid::parse_str(&raw).map_err(|_| Error::bad())?);
    let body: CreateCombat = input(req, 16 * 1024).await?;
    if body.request_id.is_nil()
        || body.expected_revision < 1
        || !(1..=MAX_COMBATANTS).contains(&body.combatants.len())
        || body.combatants.iter().any(|c| c.profile_revision < 1)
    {
        return Err(Error::bad());
    }
    let roster: Vec<_> = body
        .combatants
        .into_iter()
        .map(|c| combats::Placement {
            profile: c.profile_id,
            revision: c.profile_revision,
            at: position(c.at),
            initiative: c.initiative,
        })
        .collect();
    let pool = db.as_ref().ok_or_else(unavailable)?;
    match combats::create(
        pool,
        body.request_id,
        template,
        body.expected_revision,
        &roster,
    )
    .await
    {
        Ok(saved) => Ok(receipt(Status::CREATED, 1, saved)),
        Err(Failure::AlreadyCreated(id)) => {
            let saved = combats::load(pool, id).await.map_err(failure)?;
            let sources = &saved.sources;
            if sources.map.id != template
                || sources.map.revision != body.expected_revision
                || roster.len() != sources.roster.len()
                || roster.iter().zip(&sources.roster).any(|(p, m)| {
                    p.profile != m.profile.id
                        || p.revision != m.profile.revision
                        || p.at != m.start
                        || p.initiative != m.initiative
                })
            {
                return Err(conflict());
            }
            Ok(receipt(Status::OK, 1, saved))
        }
        Err(Failure::Storage(StoreError::Stale)) => Err(Error::new(
            Status::CONFLICT,
            Code::Conflict,
            "Reload the changed map or profile before starting combat.",
        )),
        Err(e) => Err(failure(e)),
    }
}

pub(super) fn encounter(raw: &str) -> Result<EncounterId, Error> {
    Uuid::parse_str(raw)
        .map(EncounterId)
        .map_err(|_| Error::bad())
}

pub(super) async fn read(
    State(db): State<Option<PgPool>>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::GET {
        return Err(Error::method());
    }
    let saved = combats::load(db.as_ref().ok_or_else(unavailable)?, encounter(&raw)?)
        .await
        .map_err(failure)?;
    Ok(respond(Status::OK, saved.combat.revision(), view(saved)))
}

pub(super) fn action(cmd: CombatCommand) -> Action {
    use combat_core::skirmish::combat::{ConditionChange as Change, ConditionId as Id};
    use CombatCommand::*;
    Action::Turn(match cmd {
        UseDoor {
            combatant_id,
            door_id,
            open,
        } => doors::used(combatant_id, door_id, open),
        SetDoor { door_id, state } => doors::ruled(door_id, state),
        SetObjectHp {
            object_id,
            current_hp,
            maximum_hp,
        } => breakage::hp(object_id, current_hp, maximum_hp),
        DamageObject { object_id, amount } => breakage::damage(object_id, amount),
        BreakObject { object_id } => breakage::smash(object_id),
        SetBreakTrigger { object_id, cells } => breakage::link(object_id, cells),
        CollapseFloor { cells } => breakage::collapse(cells),
        LandCreature {
            combatant_id,
            destination,
            damage,
        } => breakage::land(combatant_id, destination, damage),
        ApplyCondition { effect } => Command::Condition(Change::Apply(conditions::effect(effect))),
        EditCondition {
            condition_id,
            duration,
            note,
        } => Command::Condition(Change::Edit(
            Id(condition_id.0),
            duration.map(conditions::duration),
            note,
        )),
        RemoveCondition { condition_id } => Command::Condition(Change::Remove(Id(condition_id.0))),
        Roll {
            dice_count,
            die_sides,
            bonus,
            target,
        } => {
            return Action::Roll(
                Dice {
                    count: dice_count,
                    sides: die_sides,
                    bonus,
                },
                target.map(|t| {
                    (
                        EntityId(t.combatant_id.0),
                        combats::damage_kind(t.damage_type),
                    )
                }),
            )
        }
        TypedDamage {
            combatant_id,
            parts,
        } => Command::Health(
            EntityId(combatant_id.0),
            HealthChange::TypedDamage(
                parts
                    .into_iter()
                    .map(|p| DamageComponent {
                        kind: combats::damage_kind(p.damage_type),
                        amount: p.amount,
                    })
                    .collect(),
            ),
        ),
        Adjudicate {
            combatant_id,
            status,
        } => Command::Adjudicate(
            EntityId(combatant_id.0),
            match status {
                DownStatus::Pending => Decision::Pending,
                DownStatus::Unconscious => Decision::Unconscious,
                DownStatus::Defeated => Decision::Defeated,
            },
        ),
        OverrideHp {
            combatant_id,
            current_hp,
            temporary_hp,
            reason,
        } => Command::Health(
            EntityId(combatant_id.0),
            HealthChange::Override {
                hp: HitPoints {
                    current: current_hp,
                    temporary: temporary_hp,
                },
                reason,
            },
        ),
        Damage {
            combatant_id,
            amount,
        } => Command::Health(EntityId(combatant_id.0), HealthChange::Damage(amount)),
        Heal {
            combatant_id,
            amount,
        } => Command::Health(EntityId(combatant_id.0), HealthChange::Heal(amount)),
        SetTemporaryHp {
            combatant_id,
            amount,
        } => Command::Health(
            EntityId(combatant_id.0),
            HealthChange::ReplaceTemporary(amount),
        ),
        Start {} => Command::Start,
        Pause {} => Command::Pause,
        Resume {} => Command::Resume,
        EndCombat {} => Command::EndCombat,
        EndTurn { combatant_id } => Command::EndTurn(EntityId(combatant_id.0)),
        Spend {
            combatant_id,
            resource,
        } => Command::Spend(
            EntityId(combatant_id.0),
            match resource {
                CombatResource::Action => Resource::Action,
                CombatResource::BonusAction => Resource::BonusAction,
                CombatResource::Reaction => Resource::Reaction,
            },
        ),
        Walk {
            combatant_id,
            destination,
        } => return Action::Walk(EntityId(combatant_id.0), position(destination)),
        Fly {
            combatant_id,
            destination,
        } => return Action::Fly(EntityId(combatant_id.0), position(destination)),
    })
}

/// The inverse of `action`, for the DM log.
fn command_of(action: Action) -> CombatCommand {
    use CombatCommand as C;
    let who = |id: EntityId| CombatantId(id.0);
    match action {
        Action::Roll(dice, target) => C::Roll {
            dice_count: dice.count,
            die_sides: dice.sides,
            bonus: dice.bonus,
            target: target.map(|(id, kind)| DamageTarget {
                combatant_id: who(id),
                damage_type: combats::wire_kind(kind),
            }),
        },
        Action::Walk(id, to) => C::Walk {
            combatant_id: who(id),
            destination: cell(to),
        },
        Action::Fly(id, to) => C::Fly {
            combatant_id: who(id),
            destination: cell(to),
        },
        Action::Turn(command) => match command {
            Command::Condition(change) => conditions::command(change),
            Command::Door(change) => doors::command(change),
            Command::Terrain(change) => breakage::command(change),
            Command::Start => C::Start {},
            Command::Pause => C::Pause {},
            Command::Resume => C::Resume {},
            Command::EndCombat => C::EndCombat {},
            Command::EndTurn(id) => C::EndTurn {
                combatant_id: who(id),
            },
            Command::Spend(id, resource) => C::Spend {
                combatant_id: who(id),
                resource: match resource {
                    Resource::Action => CombatResource::Action,
                    Resource::BonusAction => CombatResource::BonusAction,
                    Resource::Reaction => CombatResource::Reaction,
                },
            },
            Command::Adjudicate(id, decision) => C::Adjudicate {
                combatant_id: who(id),
                status: down_status(decision),
            },
            Command::Health(id, change) => {
                let combatant_id = who(id);
                match change {
                    HealthChange::Damage(amount) => C::Damage {
                        combatant_id,
                        amount,
                    },
                    HealthChange::Heal(amount) => C::Heal {
                        combatant_id,
                        amount,
                    },
                    HealthChange::ReplaceTemporary(amount) => C::SetTemporaryHp {
                        combatant_id,
                        amount,
                    },
                    HealthChange::TypedDamage(parts) => C::TypedDamage {
                        combatant_id,
                        parts: parts
                            .into_iter()
                            .map(|p| DamagePart {
                                damage_type: combats::wire_kind(p.kind),
                                amount: p.amount,
                            })
                            .collect(),
                    },
                    HealthChange::Override { hp, reason } => C::OverrideHp {
                        combatant_id,
                        current_hp: hp.current,
                        temporary_hp: hp.temporary,
                        reason,
                    },
                }
            }
        },
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Page {
    before: Option<i32>,
}

/// DM only, behind the same guard as every other combat route.
pub(super) async fn history(
    State(db): State<Option<PgPool>>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::GET {
        return Err(Error::method());
    }
    let id = encounter(&raw)?;
    let Query(page) = Query::<Page>::try_from_uri(req.uri()).map_err(|_| Error::bad())?;
    let before = page.before.unwrap_or(i32::MAX);
    if before < 2 {
        return Err(Error::bad());
    }
    let (revision, events) = combats::history(db.as_ref().ok_or_else(unavailable)?, id, before)
        .await
        .map_err(|e| failure(e.into()))?;
    let events = events
        .into_iter()
        .map(|e| CombatEvent {
            revision: e.revision,
            at: e.at,
            command: e.action.map(command_of),
            outcome: e.outcome,
        })
        .collect();
    Ok(respond(
        Status::OK,
        revision,
        CombatHistory { revision, events },
    ))
}

pub(super) async fn command(
    State(db): State<Option<PgPool>>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::POST {
        return Err(Error::method());
    }
    let id = encounter(&raw)?;
    let rev = revision(req.headers())?;
    let body: CombatIntent = // Fits a collapse of every square one fight allows.
        input(req, 8 * 1024).await?;
    let typed = matches!(&body.command, CombatCommand::TypedDamage { .. });
    if body.request_id.is_nil() {
        return Err(Error::bad());
    }
    let pool = db.as_ref().ok_or_else(unavailable)?;
    match combats::apply(pool, id, body.request_id, rev, action(body.command)).await {
        Ok(saved) => Ok(receipt(Status::OK, saved.combat.revision(), saved)),
        Err(Failure::Rejected(CombatError::UnchangedHp)) if typed => Err(rejected(
            "No damage applied. Check the target’s defenses and remaining HP.",
        )),
        Err(Failure::AlreadyAccepted(original, outcome)) => {
            let mut saved = combats::load(pool, id).await.map_err(failure)?;
            saved.outcome = outcome;
            Ok(receipt(Status::OK, original, saved))
        }
        Err(e) => Err(failure(e)),
    }
}
