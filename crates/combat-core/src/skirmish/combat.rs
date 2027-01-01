//! M5 turns over a fresh skirmish. Only this aggregate can mutate its board.
use super::{Combatant, Skirmish, SkirmishError, StartError, MAX_COMBATANTS, MAX_FEET};
use crate::EntityId;
use grid_engine::{
    surface::{SurfaceGraph, Waypoint},
    GridPosition,
};
use serde::{Deserialize, Serialize};
use std::{cmp::Reverse, collections::BTreeSet};

mod conditions;
pub use conditions::{
    Boundary, Condition, ConditionChange, ConditionId, ConditionKind, Countdown, Effect,
    MAX_CONDITIONS,
};
mod breakage;
pub use breakage::{
    Object, ObjectHp, ObjectId, ObjectState, Place, TerrainChange, MAX_CHANGED_OBJECTS,
    MAX_COLLAPSED,
};
mod doors;
pub use doors::{Door, DoorChange, DoorId, DoorState, Terrain, MAX_CHANGED_DOORS};
mod damage;
pub use damage::{DamageComponent, DamageKind, Defenses, Dice, Roll, MAX_DAMAGE_COMPONENTS};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Phase {
    Draft,
    Active,
    Paused,
    Completed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Resource {
    Action,
    BonusAction,
    Reaction,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Resources {
    pub action: bool,
    pub bonus_action: bool,
    pub reaction: bool,
    /// One free object interaction. Omitted while available, as in saves made before M7.
    #[serde(default = "available", skip_serializing_if = "is_available")]
    pub interaction: bool,
}

fn available() -> bool {
    true
}

fn is_available(interaction: &bool) -> bool {
    *interaction
}

impl Resources {
    const FULL: Self = Self {
        action: true,
        bonus_action: true,
        reaction: true,
        interaction: true,
    };
}

pub struct Participant {
    pub creature: Combatant,
    pub initiative: i32,
    pub max_hp: u32,
    pub defenses: Defenses,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Turn {
    pub decision: Decision,
    defenses: Defenses,
    pub max_hp: u32,
    pub hp: HitPoints,
    pub id: EntityId,
    pub initiative: i32,
    pub resources: Resources,
    walk_feet: u32,
    flight_feet: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HitPoints {
    pub current: u32,
    pub temporary: u32,
}

const MAX_HP: u32 = 99_999;

/// DM annotation only. A pending decision is visible only at zero HP.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum Decision {
    #[default]
    Pending,
    Unconscious,
    Defeated,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum HealthChange {
    /// Final, already adjudicated amount.
    Damage(u32),
    TypedDamage(Vec<DamageComponent>),
    Override {
        hp: HitPoints,
        reason: String,
    },
    Heal(u32),
    ReplaceTemporary(u32),
}

impl HitPoints {
    /// A prompt for the DM. No automatic death saves or turn changes.
    pub fn is_defeated(self) -> bool {
        self.current == 0
    }

    fn damaged(self, amount: u32) -> Self {
        Self {
            temporary: self.temporary.saturating_sub(amount),
            current: self
                .current
                .saturating_sub(amount.saturating_sub(self.temporary)),
        }
    }

    fn changed(
        self,
        change: HealthChange,
        max: u32,
        defenses: &Defenses,
    ) -> Result<Self, CombatError> {
        use HealthChange::*;
        let mut next = self;
        match change {
            Damage(amount @ 1..=MAX_HP) => next = self.damaged(amount),
            TypedDamage(parts) => next = self.damaged(defenses.resolve(&parts)?),
            Override { hp, reason } if hp.current <= max && hp.temporary <= MAX_HP => {
                if reason.chars().any(char::is_control) {
                    return Err(CombatError::InvalidReason);
                }
                super::Reason::new(&reason).ok_or(CombatError::InvalidReason)?;
                next = hp;
            }
            Heal(amount @ 1..=MAX_HP) => next.current = (self.current + amount).min(max),
            ReplaceTemporary(amount @ 0..=MAX_HP) => next.temporary = amount,
            _ => return Err(CombatError::InvalidAmount),
        }
        if next == self {
            return Err(CombatError::UnchangedHp);
        }
        Ok(next)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum Command {
    Door(DoorChange),
    Terrain(TerrainChange),
    Condition(ConditionChange),
    Health(EntityId, HealthChange),
    Adjudicate(EntityId, Decision),
    Start,
    Pause,
    Resume,
    EndCombat,
    EndTurn(EntityId),
    Spend(EntityId, Resource),
}

#[derive(Debug, PartialEq, Eq)]
pub enum CombatError {
    UnknownObject,
    ObjectBroken,
    InvalidObjectHp,
    NoObjectHp,
    TooManyObjects,
    /// Empty, repeated or missing squares.
    InvalidTrigger,
    InvalidCollapse,
    StairLanding,
    LastFloor,
    TooManyCollapsed,
    /// The creature must land before it can move.
    NoFloor,
    StillSupported,
    UnknownDoor,
    DoorOutOfReach,
    DoorLocked,
    DoorUnchanged,
    DoorObstructed,
    TooManyDoors,
    InvalidCondition,
    Immobilized,
    InvalidDice,
    InvalidReason,
    InvalidAmount,
    InvalidDecision,
    UnchangedHp,
    WrongPhase,
    NotCurrentTurn,
    AlreadySpent,
    RoundExhausted,
    Board(SkirmishError),
}

impl From<SkirmishError> for CombatError {
    fn from(error: SkirmishError) -> Self {
        Self::Board(error)
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct Combat {
    doors: Vec<Door>,
    objects: Vec<Object>,
    collapsed: BTreeSet<GridPosition>,
    triggers: Vec<breakage::Trigger>,
    conditions: Vec<Condition>,
    board: Skirmish,
    order: Vec<Turn>,
    phase: Phase,
    round: u32,
    current: usize,
}

impl Combat {
    /// Supply each creature at full speed with its initiative and profile maximum HP. Input order breaks ties.
    pub fn draft(
        terrain: impl Into<Terrain>,
        roster: Vec<Participant>,
    ) -> Result<Self, StartError> {
        let Terrain {
            graph,
            doors,
            objects,
        } = terrain.into();
        if !(1..=MAX_COMBATANTS).contains(&roster.len())
            || roster.iter().any(|p| {
                let c = p.creature;
                !(1..=MAX_HP).contains(&p.max_hp)
                    || c.remaining_feet > MAX_FEET
                    || c.remaining_flight_feet > MAX_FEET
            })
        {
            return Err(StartError::InvalidRoster);
        }
        let board = Skirmish::start(graph, roster.iter().map(|p| p.creature).collect())?;
        let mut order: Vec<_> = roster
            .into_iter()
            .map(|p| Turn {
                defenses: p.defenses,
                decision: Decision::Pending,
                max_hp: p.max_hp,
                hp: HitPoints {
                    current: p.max_hp,
                    temporary: 0,
                },
                id: p.creature.id,
                initiative: p.initiative,
                resources: Resources::FULL,
                walk_feet: p.creature.remaining_feet,
                flight_feet: p.creature.remaining_flight_feet,
            })
            .collect();
        order.sort_by_key(|turn| Reverse(turn.initiative));
        Ok(Self {
            doors,
            objects,
            collapsed: BTreeSet::new(),
            triggers: vec![],
            board,
            order,
            conditions: Vec::new(),
            phase: Phase::Draft,
            round: 0,
            current: 0,
        })
    }

    pub fn board(&self) -> &Skirmish {
        &self.board
    }
    pub fn order(&self) -> &[Turn] {
        &self.order
    }
    pub fn phase(&self) -> Phase {
        self.phase
    }
    pub fn round(&self) -> u32 {
        self.round
    }
    pub fn revision(&self) -> i32 {
        self.board.revision()
    }

    /// Pausing retains the current creature but prevents it from acting.
    pub fn current(&self) -> Option<EntityId> {
        match self.phase {
            Phase::Active | Phase::Paused => Some(self.order[self.current].id),
            Phase::Draft | Phase::Completed => None,
        }
    }

    fn require_turn(&self, id: EntityId) -> Result<(), CombatError> {
        if self.phase != Phase::Active {
            return Err(CombatError::WrongPhase);
        }
        if self.current() != Some(id) {
            return Err(CombatError::NotCurrentTurn);
        }
        Ok(())
    }

    fn target(&mut self, id: EntityId) -> Result<&mut Turn, CombatError> {
        self.order
            .iter_mut()
            .find(|t| t.id == id)
            .ok_or(SkirmishError::UnknownCombatant.into())
    }

    pub fn apply(&mut self, expected: i32, command: Command) -> Result<(), CombatError> {
        if expected != self.revision() {
            return Err(SkirmishError::Stale.into());
        }
        let revision = self.board.next_revision()?;
        match (self.phase, command) {
            (Phase::Draft, Command::Start) => {
                self.phase = Phase::Active;
                self.round = 1;
            }
            (Phase::Active, Command::Pause) => self.phase = Phase::Paused,
            (Phase::Paused, Command::Resume) => self.phase = Phase::Active,
            (Phase::Active | Phase::Paused, Command::EndCombat) => self.phase = Phase::Completed,
            (Phase::Active, Command::EndTurn(id)) => {
                self.require_turn(id)?;
                self.advance()?;
            }
            (Phase::Active, Command::Condition(change)) => {
                self.change_condition(change, revision)?
            }
            (Phase::Active, Command::Door(change)) => self.change_door(change)?,
            (Phase::Active, Command::Terrain(change)) => self.change_terrain(change)?,
            (Phase::Active, Command::Health(id, change)) => {
                let turn = self.target(id)?;
                turn.hp = turn.hp.changed(change, turn.max_hp, &turn.defenses)?;
                if !turn.hp.is_defeated() {
                    turn.decision = Decision::Pending;
                }
            }
            (Phase::Active, Command::Adjudicate(id, decision)) => {
                let turn = self.target(id)?;
                if !turn.hp.is_defeated() || decision == turn.decision {
                    return Err(CombatError::InvalidDecision);
                }
                turn.decision = decision;
            }
            (Phase::Active, Command::Spend(id, resource)) => {
                if resource != Resource::Reaction {
                    self.require_turn(id)?;
                }
                let turn = self.target(id)?;
                let available = match resource {
                    Resource::Action => &mut turn.resources.action,
                    Resource::BonusAction => &mut turn.resources.bonus_action,
                    Resource::Reaction => &mut turn.resources.reaction,
                };
                if !*available {
                    return Err(CombatError::AlreadySpent);
                }
                *available = false;
            }
            _ => return Err(CombatError::WrongPhase),
        }
        self.board.revision = revision;
        Ok(())
    }

    fn advance(&mut self) -> Result<(), CombatError> {
        let outgoing = self.order[self.current].id;
        let next = (self.current + 1) % self.order.len();
        let turn = &mut self.order[next];
        let index = self.board.index(turn.id)?;
        if next == 0 {
            self.round = self
                .round
                .checked_add(1)
                .ok_or(CombatError::RoundExhausted)?;
        }
        self.current = next;
        turn.resources = Resources::FULL;
        let mover = &mut self.board.combatants[index];
        mover.remaining_feet = turn.walk_feet;
        mover.remaining_flight_feet = turn.flight_feet;
        let incoming = turn.id;
        self.tick_conditions(outgoing, incoming, next == 0);
        Ok(())
    }

    pub fn walk(
        &mut self,
        expected: i32,
        id: EntityId,
        to: GridPosition,
    ) -> Result<Vec<Waypoint>, CombatError> {
        self.require_turn(id)?;
        self.require_floor(id)?;
        if self.immobilized(id) {
            return Err(CombatError::Immobilized);
        }
        Ok(self.board.walk(expected, id, to)?)
    }

    pub fn fly(
        &mut self,
        expected: i32,
        id: EntityId,
        to: GridPosition,
    ) -> Result<Vec<Waypoint>, CombatError> {
        self.require_turn(id)?;
        self.require_floor(id)?;
        if self.immobilized(id) {
            return Err(CombatError::Immobilized);
        }
        Ok(self.board.fly(expected, id, to)?)
    }
}

mod snapshot;
pub use snapshot::{InvalidSnapshot, Snapshot};

#[cfg(test)]
mod tests;
