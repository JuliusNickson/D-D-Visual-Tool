use super::*;

/// Mutable state only. Rebuild the draft from the original sources first so
/// initiative ties, speed limits and footprints come from the captured roster.
#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    phase: Phase,
    round: u32,
    current: usize,
    turns: Vec<Balance>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    conditions: Vec<Condition>,
    /// Only doors that differ from the captured map.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(super) doors: Vec<doors::ChangedDoor>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Balance {
    id: EntityId,
    position: GridPosition,
    walk: u32,
    flight: u32,
    resources: Resources,
    // Full health uses the original M5.2 representation (no HP field).
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "read_hp"
    )]
    hp: Option<HitPoints>,
    #[serde(default)]
    decision: Decision,
}

// Missing is valid, explicit null is not.
fn read_hp<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<HitPoints>, D::Error> {
    HitPoints::deserialize(d).map(Some)
}

#[derive(Debug, PartialEq, Eq)]
pub struct InvalidSnapshot;

impl Combat {
    pub fn snapshot(&self) -> Snapshot {
        let turns = self
            .order
            .iter()
            .map(|turn| {
                // Every turn belongs to exactly one validated board member.
                let c = &self.board.combatants[self.board.index(turn.id).expect("turn on board")];
                Balance {
                    id: turn.id,
                    position: c.position,
                    walk: c.remaining_feet,
                    flight: c.remaining_flight_feet,
                    resources: turn.resources,
                    decision: turn.decision,
                    hp: (turn.hp.current != turn.max_hp || turn.hp.temporary != 0)
                        .then_some(turn.hp),
                }
            })
            .collect();
        Snapshot {
            phase: self.phase,
            round: self.round,
            current: self.current,
            conditions: self.conditions.clone(),
            doors: self.saved_doors(),
            turns,
        }
    }

    pub fn restore(
        terrain: impl Into<Terrain>,
        roster: Vec<Participant>,
        revision: i32,
        state: Snapshot,
    ) -> Result<Self, InvalidSnapshot> {
        let mut combat = Self::draft(terrain, roster).map_err(|_| InvalidSnapshot)?;
        if state.phase == Phase::Draft {
            return if revision == 1 && state == combat.snapshot() {
                Ok(combat)
            } else {
                Err(InvalidSnapshot)
            };
        }
        if !combat.valid_conditions(&state.conditions, revision) {
            return Err(InvalidSnapshot);
        }
        combat.conditions = state.conditions;
        let count = combat.order.len();
        if state.turns.len() != count || state.current >= count || state.round == 0 {
            return Err(InvalidSnapshot);
        }
        // Creation, start, completed turns and any required phase change.
        let minimum = 2
            + u64::from(state.round - 1) * count as u64
            + state.current as u64
            + u64::from(state.phase != Phase::Active);
        if i64::from(revision) < minimum as i64 {
            return Err(InvalidSnapshot);
        }
        for (turn, b) in combat.order.iter_mut().zip(state.turns) {
            if b.id != turn.id
                || b.walk > turn.walk_feet
                || b.flight > turn.flight_feet
                || !(turn.walk_feet - b.walk).is_multiple_of(grid_engine::FEET_PER_CELL)
                || !(turn.flight_feet - b.flight).is_multiple_of(grid_engine::FEET_PER_CELL)
            {
                return Err(InvalidSnapshot);
            }
            let index = combat.board.index(b.id).map_err(|_| InvalidSnapshot)?;
            let c = &mut combat.board.combatants[index];
            c.position = b.position;
            c.remaining_feet = b.walk;
            c.remaining_flight_feet = b.flight;
            if let Some(hp) = b.hp {
                if hp.current > turn.max_hp || hp.temporary > MAX_HP {
                    return Err(InvalidSnapshot);
                }
                turn.hp = hp;
            }
            if b.decision != Decision::Pending && turn.hp.current > 0 {
                return Err(InvalidSnapshot);
            }
            turn.decision = b.decision;
            turn.resources = b.resources;
        }
        combat.restore_doors(state.doors)?;
        // Validate all final footprints together, including moves through vacated spaces
        // and creatures standing in open doorways.
        combat.board = Skirmish::start(combat.board.terrain, combat.board.combatants)
            .map_err(|_| InvalidSnapshot)?;
        combat.board.revision = revision;
        combat.phase = state.phase;
        combat.round = state.round;
        combat.current = state.current;
        Ok(combat)
    }
}
