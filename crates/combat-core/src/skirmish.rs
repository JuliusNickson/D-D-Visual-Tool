//! Several creatures on one immutable terrain snapshot. There is no turn order yet, so each
//! creature spends its own allowance and the DM chooses who moves.
use crate::EntityId;
use grid_engine::{
    surface::{Footprint, Occupants, Routes, SurfaceGraph, Waypoint},
    GridPosition,
};

pub const MAX_COMBATANTS: usize = 32;

/// Creatures on the same side are allies.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Players,
    Enemies,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Combatant {
    pub id: EntityId,
    pub side: Side,
    pub size: Footprint,
    pub position: GridPosition,
    pub remaining_feet: u32,
}

/// Indexes refer to the roster passed to [`Skirmish::start`].
#[derive(Debug, PartialEq, Eq)]
pub enum StartError {
    InvalidRoster,
    Unsupported(usize),
    Overlapping(usize),
}

#[derive(Debug, PartialEq, Eq)]
pub enum SkirmishError {
    UnknownCombatant,
    Stale,
    Occupied,
    Unreachable,
    RevisionExhausted,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Skirmish {
    terrain: SurfaceGraph,
    combatants: Vec<Combatant>,
    revision: i32,
}

/// Everyone else, as seen by a creature on `side`.
fn others<'a>(side: Side, rest: impl IntoIterator<Item = &'a Combatant>) -> Occupants {
    rest.into_iter().fold(Occupants::default(), |all, c| {
        if c.side == side {
            all.with_ally(c.position, c.size)
        } else {
            all.with_other(c.position, c.size)
        }
    })
}

impl Skirmish {
    pub fn start(terrain: SurfaceGraph, combatants: Vec<Combatant>) -> Result<Self, StartError> {
        if !(1..=MAX_COMBATANTS).contains(&combatants.len()) {
            return Err(StartError::InvalidRoster);
        }
        for (i, c) in combatants.iter().enumerate() {
            let earlier = &combatants[..i];
            if earlier.iter().any(|e| e.id == c.id) {
                return Err(StartError::InvalidRoster);
            }
            if !terrain.supports(c.position, c.size) {
                return Err(StartError::Unsupported(i));
            }
            if !others(c.side, earlier).allow_stopping(c.position, c.size) {
                return Err(StartError::Overlapping(i));
            }
        }
        Ok(Self {
            terrain,
            combatants,
            revision: 1,
        })
    }

    pub fn combatants(&self) -> &[Combatant] {
        &self.combatants
    }
    pub fn revision(&self) -> i32 {
        self.revision
    }

    fn index(&self, id: EntityId) -> Result<usize, SkirmishError> {
        self.combatants
            .iter()
            .position(|c| c.id == id)
            .ok_or(SkirmishError::UnknownCombatant)
    }

    fn others(&self, mover: Combatant) -> Occupants {
        others(
            mover.side,
            self.combatants.iter().filter(|c| c.id != mover.id),
        )
    }

    /// Every square this creature can reach or cross with its remaining allowance.
    pub fn range(&self, id: EntityId) -> Result<Routes, SkirmishError> {
        let mover = self.combatants[self.index(id)?];
        self.terrain
            .routes_among(
                mover.position,
                mover.size,
                mover.remaining_feet,
                &self.others(mover),
            )
            .ok_or(SkirmishError::Unreachable)
    }

    pub fn preview(
        &self,
        expected: i32,
        id: EntityId,
        destination: GridPosition,
    ) -> Result<Vec<Waypoint>, SkirmishError> {
        let mover = self.combatants[self.index(id)?];
        if self.revision != expected {
            return Err(SkirmishError::Stale);
        }
        if !self.others(mover).allow_stopping(destination, mover.size) {
            return Err(SkirmishError::Occupied);
        }
        self.range(id)?
            .path_to(destination)
            .ok_or(SkirmishError::Unreachable)
    }

    /// The caller supplies only an intent. The cost always comes from the current state.
    pub fn walk(
        &mut self,
        expected: i32,
        id: EntityId,
        destination: GridPosition,
    ) -> Result<Vec<Waypoint>, SkirmishError> {
        let path = self.preview(expected, id, destination)?;
        let cost = path.last().ok_or(SkirmishError::Unreachable)?.cost_feet;
        let index = self.index(id)?;
        let remaining = self.combatants[index]
            .remaining_feet
            .checked_sub(cost)
            .ok_or(SkirmishError::Unreachable)?;
        let revision = self
            .revision
            .checked_add(1)
            .ok_or(SkirmishError::RevisionExhausted)?;
        let mover = &mut self.combatants[index];
        mover.position = destination;
        mover.remaining_feet = remaining;
        self.revision = revision;
        Ok(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;
    use Side::*;

    fn at(x: i32, y: i32) -> GridPosition {
        GridPosition { x, y, z: 0 }
    }
    fn id(n: u128) -> EntityId {
        EntityId(Uuid::from_u128(n))
    }
    fn one(n: u128, side: Side, x: i32) -> Combatant {
        Combatant {
            id: id(n),
            side,
            size: Footprint::SINGLE,
            position: at(x, 0),
            remaining_feet: 30,
        }
    }
    fn hall(width: i32, depth: i32) -> SurfaceGraph {
        let cells = (0..width).flat_map(|x| (0..depth).map(move |y| at(x, y)));
        SurfaceGraph::new(cells, [], []).unwrap()
    }
    fn start(roster: Vec<Combatant>) -> Skirmish {
        Skirmish::start(hall(8, 1), roster).unwrap()
    }

    #[test]
    fn sides_decide_who_can_be_passed_and_it_works_for_both() {
        // Two players and two enemies alternate along a corridor.
        let s = start(vec![
            one(1, Players, 0),
            one(2, Players, 1),
            one(3, Enemies, 3),
            one(4, Enemies, 4),
        ]);
        let stops = |n| -> Vec<i32> {
            s.range(id(n))
                .unwrap()
                .reachable()
                .map(|p| p.cell.x)
                .collect()
        };
        assert_eq!(stops(1), [2]);
        assert_eq!(stops(2), [2]);
        assert_eq!(stops(3), [2, 5, 6, 7]);
        assert_eq!(stops(4), [2, 5, 6, 7]);
        assert_eq!(s.preview(1, id(1), at(1, 0)), Err(SkirmishError::Occupied));
        assert_eq!(s.preview(1, id(1), at(3, 0)), Err(SkirmishError::Occupied));
        assert_eq!(
            s.preview(1, id(1), at(5, 0)),
            Err(SkirmishError::Unreachable)
        );
        assert_eq!(
            s.preview(1, id(1), at(0, 0)),
            Err(SkirmishError::Unreachable)
        );
    }

    #[test]
    fn a_move_updates_one_creature_and_everyone_elses_options() {
        let mut s = start(vec![
            one(1, Players, 0),
            one(2, Players, 1),
            one(3, Enemies, 3),
        ]);
        assert_eq!(s.walk(1, id(1), at(2, 0)).unwrap().len(), 3);
        assert_eq!(s.revision(), 2);
        assert_eq!(
            s.combatants()
                .iter()
                .map(|c| (c.position.x, c.remaining_feet))
                .collect::<Vec<_>>(),
            [(2, 20), (1, 30), (3, 30)]
        );
        // The second player used to have a free square ahead.
        assert_eq!(s.preview(2, id(2), at(2, 0)), Err(SkirmishError::Occupied));
        assert!(s.preview(2, id(2), at(0, 0)).is_ok());
        // A preview made before the move cannot be confirmed, even for another creature.
        assert_eq!(s.walk(1, id(2), at(0, 0)), Err(SkirmishError::Stale));
        // Split movement keeps spending the same allowance.
        s.walk(2, id(1), at(0, 0)).unwrap();
        assert_eq!(s.combatants()[0].remaining_feet, 10);
        assert_eq!(s.combatants()[1], one(2, Players, 1));
    }

    #[test]
    fn rejected_commands_change_nothing() {
        let roster = || vec![one(1, Players, 0), one(2, Enemies, 2)];
        let mut s = start(roster());
        for (rev, who, to, error) in [
            (1, 9, 1, SkirmishError::UnknownCombatant),
            (2, 1, 1, SkirmishError::Stale),
            (1, 1, 2, SkirmishError::Occupied),
            (1, 1, 3, SkirmishError::Unreachable),
        ] {
            assert_eq!(s.walk(rev, id(who), at(to, 0)), Err(error));
        }
        assert_eq!(s, start(roster()));
        s.revision = i32::MAX;
        assert_eq!(
            s.walk(i32::MAX, id(1), at(1, 0)),
            Err(SkirmishError::RevisionExhausted)
        );
        assert_eq!(s.combatants(), roster());
    }

    #[test]
    fn rosters_are_bounded_and_every_start_must_be_free_floor() {
        let begin = |roster| Skirmish::start(hall(40, 2), roster).map(|s| s.combatants().len());
        assert_eq!(begin(vec![]), Err(StartError::InvalidRoster));
        let many = |n: i32| {
            (0..n)
                .map(|x| one(x as u128, Players, x))
                .collect::<Vec<_>>()
        };
        assert_eq!(begin(many(32)), Ok(32));
        assert_eq!(begin(many(33)), Err(StartError::InvalidRoster));
        assert_eq!(
            begin(vec![one(1, Players, 0), one(1, Players, 1)]),
            Err(StartError::InvalidRoster)
        );
        assert_eq!(
            begin(vec![one(1, Players, 0), one(2, Players, 40)]),
            Err(StartError::Unsupported(1))
        );
        // Allies may be passed, but never share a starting space.
        let large = Combatant {
            size: Footprint::square(2).unwrap(),
            ..one(1, Players, 0)
        };
        assert_eq!(
            begin(vec![large, one(2, Players, 1)]),
            Err(StartError::Overlapping(1))
        );
        assert_eq!(begin(vec![large, one(2, Players, 2)]), Ok(2));
    }

    #[test]
    fn a_large_creature_is_stopped_by_one_enemy_in_a_two_wide_hall() {
        let large = Combatant {
            size: Footprint::square(2).unwrap(),
            ..one(1, Enemies, 0)
        };
        let guard = |side| Combatant {
            position: at(4, 1),
            ..one(2, side, 0)
        };
        let reach = |side| {
            let s = Skirmish::start(hall(8, 2), vec![large, guard(side)]).unwrap();
            let range = s.range(id(1)).unwrap();
            range.reachable().map(|p| p.cell.x).collect::<Vec<_>>()
        };
        assert_eq!(reach(Players), [1, 2]);
        assert_eq!(reach(Enemies), [1, 2, 5, 6]);
    }

    #[test]
    fn a_creature_with_no_speed_stays_put() {
        let still = Combatant {
            remaining_feet: 0,
            ..one(1, Players, 0)
        };
        let mut s = start(vec![still]);
        assert_eq!(s.range(id(1)).unwrap().reachable().count(), 0);
        assert_eq!(s.walk(1, id(1), at(1, 0)), Err(SkirmishError::Unreachable));
    }
}
