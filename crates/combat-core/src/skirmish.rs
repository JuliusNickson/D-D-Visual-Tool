//! Several creatures on one immutable terrain snapshot. In practice, each
//! creature spends its own allowance and the DM chooses who moves.
pub mod combat;
pub mod targeting;

use crate::EntityId;
use grid_engine::{
    surface::{Footprint, Occupants, Routes, SurfaceGraph, Waypoint},
    GridPosition, FEET_PER_CELL,
};
use std::collections::BTreeSet;

pub const MAX_COMBATANTS: usize = 32;
/// The log is never trimmed, so a full one refuses further overrides.
pub const MAX_OVERRIDES: usize = 500;
/// Matches the largest speed a profile may have.
pub const MAX_FEET: u32 = 1000;
pub const MAX_REASON_CHARS: usize = 200;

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
    pub remaining_flight_feet: u32,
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
    /// The creature does not fit on the floor there.
    Unsupported,
    TooManyFeet,
    InvalidDisplacement,
    OutOfRange,
    BlockedPush,
    /// Aimed at a point beyond the edge or height of the map.
    OutsideMap,
    /// An override must change something, so every log entry means something.
    Unchanged,
    LogFull,
    RevisionExhausted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Displacement {
    Teleport {
        destination: GridPosition,
        range_feet: u32,
    },
    Force {
        dx: i32,
        dy: i32,
        distance_feet: u32,
    },
}

#[derive(Debug, PartialEq, Eq)]
pub struct Displaced {
    pub path: Vec<GridPosition>,
    pub distance_feet: u32,
    pub stopped_early: bool,
}

/// Why the DM set the rules aside. Trimmed, 1–200 characters on one line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reason(String);

impl Reason {
    pub fn new(text: &str) -> Option<Self> {
        let text = text.trim();
        let fits = (1..=MAX_REASON_CHARS).contains(&text.chars().count());
        (fits && !text.chars().any(char::is_control)).then(|| Self(text.into()))
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// What the DM asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ruling {
    Place(GridPosition),
    Movement(u32),
}

/// What an override did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Change {
    Place {
        from: GridPosition,
        to: GridPosition,
    },
    Movement {
        from_feet: u32,
        to_feet: u32,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Override {
    /// The revision this override produced. It also orders the log.
    pub revision: i32,
    pub combatant: EntityId,
    pub change: Change,
    pub reason: Reason,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Skirmish {
    terrain: SurfaceGraph,
    combatants: Vec<Combatant>,
    overrides: Vec<Override>,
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
        Self::start_over(terrain, combatants, &BTreeSet::new())
    }

    /// A creature may lack a floor only where one of its squares collapsed.
    fn start_over(
        terrain: SurfaceGraph,
        combatants: Vec<Combatant>,
        collapsed: &BTreeSet<GridPosition>,
    ) -> Result<Self, StartError> {
        let fell = |c: &Combatant| {
            let cells: Option<Vec<_>> = c.size.cells(c.position).collect();
            cells.is_some_and(|cells| {
                let gone = |p| collapsed.contains(p);
                cells.iter().any(gone)
                    && cells
                        .iter()
                        .all(|p| gone(p) || terrain.supports(*p, Footprint::SINGLE))
            })
        };
        if !(1..=MAX_COMBATANTS).contains(&combatants.len()) {
            return Err(StartError::InvalidRoster);
        }
        for (i, c) in combatants.iter().enumerate() {
            let earlier = &combatants[..i];
            if earlier.iter().any(|e| e.id == c.id) {
                return Err(StartError::InvalidRoster);
            }
            if !terrain.supports(c.position, c.size) && !fell(c) {
                return Err(StartError::Unsupported(i));
            }
            if !others(c.side, earlier).allow_stopping(c.position, c.size) {
                return Err(StartError::Overlapping(i));
            }
        }
        Ok(Self {
            terrain,
            combatants,
            overrides: Vec::new(),
            revision: 1,
        })
    }

    pub fn combatants(&self) -> &[Combatant] {
        &self.combatants
    }
    pub fn revision(&self) -> i32 {
        self.revision
    }
    /// Every override so far, oldest first.
    pub fn overrides(&self) -> &[Override] {
        &self.overrides
    }

    fn next_revision(&self) -> Result<i32, SkirmishError> {
        self.revision
            .checked_add(1)
            .ok_or(SkirmishError::RevisionExhausted)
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
        let revision = self.next_revision()?;
        let mover = &mut self.combatants[index];
        mover.position = destination;
        mover.remaining_feet = remaining;
        self.revision = revision;
        Ok(path)
    }

    pub fn flight_range(&self, id: EntityId) -> Result<Routes, SkirmishError> {
        let mover = self.combatants[self.index(id)?];
        self.terrain
            .flight_routes(
                mover.position,
                mover.size,
                mover.remaining_flight_feet,
                &self.others(mover),
            )
            .ok_or(SkirmishError::Unreachable)
    }

    pub fn preview_flight(
        &self,
        expected: i32,
        id: EntityId,
        destination: GridPosition,
    ) -> Result<Vec<Waypoint>, SkirmishError> {
        let mover = self.combatants[self.index(id)?];
        if self.revision != expected {
            return Err(SkirmishError::Stale);
        }
        self.landing(mover, destination)?;
        self.flight_range(id)?
            .path_to(destination)
            .ok_or(SkirmishError::Unreachable)
    }

    pub fn fly(
        &mut self,
        expected: i32,
        id: EntityId,
        destination: GridPosition,
    ) -> Result<Vec<Waypoint>, SkirmishError> {
        let path = self.preview_flight(expected, id, destination)?;
        let cost = path.last().ok_or(SkirmishError::Unreachable)?.cost_feet;
        let index = self.index(id)?;
        let revision = self.next_revision()?;
        let mover = &mut self.combatants[index];
        mover.remaining_flight_feet = mover
            .remaining_flight_feet
            .checked_sub(cost)
            .ok_or(SkirmishError::Unreachable)?;
        mover.position = destination;
        self.revision = revision;
        Ok(path)
    }

    fn landing(&self, mover: Combatant, to: GridPosition) -> Result<(), SkirmishError> {
        if !self.terrain.supports(to, mover.size) {
            return Err(SkirmishError::Unsupported);
        }
        if !self.others(mover).allow_stopping(to, mover.size) {
            return Err(SkirmishError::Occupied);
        }
        Ok(())
    }

    /// An effect's range or distance is adjudicated by the local DM. No client-supplied
    /// path, movement expenditure or permission to ignore an occupied landing.
    pub fn preview_displacement(
        &self,
        expected: i32,
        id: EntityId,
        effect: Displacement,
    ) -> Result<Displaced, SkirmishError> {
        let mover = self.combatants[self.index(id)?];
        if self.revision != expected {
            return Err(SkirmishError::Stale);
        }
        let from = mover.position;
        match effect {
            Displacement::Teleport {
                destination: to,
                range_feet,
            } => {
                if !(1..=MAX_FEET).contains(&range_feet) {
                    return Err(SkirmishError::InvalidDisplacement);
                }
                if to == from {
                    return Err(SkirmishError::Unchanged);
                }
                let squares = from
                    .x
                    .abs_diff(to.x)
                    .max(from.y.abs_diff(to.y))
                    .max(from.z.abs_diff(to.z));
                if squares > range_feet / FEET_PER_CELL {
                    return Err(SkirmishError::OutOfRange);
                }
                self.landing(mover, to)?;
                Ok(Displaced {
                    path: vec![from, to],
                    distance_feet: squares * FEET_PER_CELL,
                    stopped_early: false,
                })
            }
            Displacement::Force {
                dx,
                dy,
                distance_feet,
            } => {
                if !(FEET_PER_CELL..=MAX_FEET).contains(&distance_feet)
                    || !distance_feet.is_multiple_of(FEET_PER_CELL)
                    || !(-1..=1).contains(&dx)
                    || !(-1..=1).contains(&dy)
                    || (dx, dy) == (0, 0)
                {
                    return Err(SkirmishError::InvalidDisplacement);
                }
                let path = self.terrain.push_path(
                    from,
                    mover.size,
                    &self.others(mover),
                    dx,
                    dy,
                    distance_feet / FEET_PER_CELL,
                );
                if path.len() < 2 {
                    return Err(SkirmishError::BlockedPush);
                }
                let actual = (path.len() as u32 - 1) * FEET_PER_CELL;
                Ok(Displaced {
                    path,
                    distance_feet: actual,
                    stopped_early: actual < distance_feet,
                })
            }
        }
    }

    pub fn displace(
        &mut self,
        expected: i32,
        id: EntityId,
        effect: Displacement,
    ) -> Result<Displaced, SkirmishError> {
        let outcome = self.preview_displacement(expected, id, effect)?;
        let to = *outcome.path.last().ok_or(SkirmishError::Unchanged)?;
        let index = self.index(id)?;
        let revision = self.next_revision()?;
        self.combatants[index].position = to;
        self.revision = revision;
        Ok(outcome)
    }

    /// Set the movement rules aside for one creature. Reach, walls and enemies on the way do not
    /// matter, and placing spends nothing. It must still fit on free floor, because every other
    /// rule relies on that. The change and its log entry always happen together.
    pub fn overrule(
        &mut self,
        expected: i32,
        id: EntityId,
        ruling: Ruling,
        reason: Reason,
    ) -> Result<&Override, SkirmishError> {
        let index = self.index(id)?;
        if self.revision != expected {
            return Err(SkirmishError::Stale);
        }
        let before = self.combatants[index];
        let mut after = before;
        let change = match ruling {
            Ruling::Place(to) => {
                self.landing(before, to)?;
                after.position = to;
                Change::Place {
                    from: before.position,
                    to,
                }
            }
            Ruling::Movement(to_feet) => {
                if to_feet > MAX_FEET {
                    return Err(SkirmishError::TooManyFeet);
                }
                after.remaining_feet = to_feet;
                Change::Movement {
                    from_feet: before.remaining_feet,
                    to_feet,
                }
            }
        };
        if after == before {
            return Err(SkirmishError::Unchanged);
        }
        if self.overrides.len() >= MAX_OVERRIDES {
            return Err(SkirmishError::LogFull);
        }
        let revision = self.next_revision()?;
        let entry = self.overrides.len();
        self.overrides.push(Override {
            revision,
            combatant: id,
            change,
            reason,
        });
        self.combatants[index] = after;
        self.revision = revision;
        Ok(&self.overrides[entry])
    }
}

#[cfg(test)]
mod tests {
    mod special_tests;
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
            remaining_flight_feet: 0,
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

    fn because(text: &str) -> Reason {
        Reason::new(text).unwrap()
    }

    #[test]
    fn an_override_ignores_reach_but_logs_exactly_what_it_changed() {
        let mut s = start(vec![one(1, Players, 0), one(2, Enemies, 1)]);
        // The enemy closes the corridor, so no walk gets past it.
        assert_eq!(
            s.preview(1, id(1), at(7, 0)),
            Err(SkirmishError::Unreachable)
        );
        let placed = Override {
            revision: 2,
            combatant: id(1),
            change: Change::Place {
                from: at(0, 0),
                to: at(7, 0),
            },
            reason: because("Thrown by the ogre"),
        };
        let ruling = Ruling::Place(at(7, 0));
        assert_eq!(
            s.overrule(1, id(1), ruling, because(" Thrown by the ogre ")),
            Ok(&placed)
        );
        assert_eq!(s.combatants()[0].position, at(7, 0));
        assert_eq!(s.combatants()[0].remaining_feet, 30);
        assert_eq!(s.combatants()[1], one(2, Enemies, 1));
        // A normal move raises the revision and never enters the log.
        s.walk(2, id(1), at(6, 0)).unwrap();
        let fed = s
            .overrule(3, id(1), Ruling::Movement(60), because("Dash"))
            .unwrap();
        assert_eq!(fed.revision, 4);
        assert_eq!(
            fed.change,
            Change::Movement {
                from_feet: 25,
                to_feet: 60
            }
        );
        assert_eq!(s.combatants()[0].remaining_feet, 60);
        assert_eq!(s.combatants()[0].position, at(6, 0));
        assert_eq!(s.overrides().len(), 2);
        assert_eq!(s.overrides()[0], placed);
        // The new allowance and square are what the next walk uses.
        assert_eq!(s.range(id(1)).unwrap().reachable().count(), 5);
    }

    #[test]
    fn a_refused_override_changes_and_logs_nothing() {
        let large = Combatant {
            size: Footprint::square(2).unwrap(),
            ..one(1, Players, 0)
        };
        let roster = || vec![large, one(2, Players, 3)];
        let mut s = Skirmish::start(hall(8, 2), roster()).unwrap();
        let place = |x, y| Ruling::Place(at(x, y));
        for (rev, who, ruling, error) in [
            (1, 9, place(5, 0), SkirmishError::UnknownCombatant),
            (2, 1, place(5, 0), SkirmishError::Stale),
            // One square of the larger space is enough, even for an ally.
            (1, 1, place(2, 0), SkirmishError::Occupied),
            (1, 1, place(7, 0), SkirmishError::Unsupported),
            (1, 1, place(0, 1), SkirmishError::Unsupported),
            (1, 1, place(i32::MAX, 0), SkirmishError::Unsupported),
            (1, 1, place(0, 0), SkirmishError::Unchanged),
            (1, 1, Ruling::Movement(30), SkirmishError::Unchanged),
            (
                1,
                1,
                Ruling::Movement(MAX_FEET + 1),
                SkirmishError::TooManyFeet,
            ),
        ] {
            assert_eq!(s.overrule(rev, id(who), ruling, because("x")), Err(error));
        }
        assert_eq!(s, Skirmish::start(hall(8, 2), roster()).unwrap());
        // It may overlap the space it is leaving.
        assert!(s.overrule(1, id(1), place(1, 0), because("Nudge")).is_ok());
        s.revision = i32::MAX;
        assert_eq!(
            s.overrule(i32::MAX, id(1), place(0, 0), because("x")),
            Err(SkirmishError::RevisionExhausted)
        );
        assert_eq!(s.overrides().len(), 1);
        assert_eq!(s.combatants()[0].position, at(1, 0));
    }

    #[test]
    fn a_full_log_refuses_overrides_but_not_walks() {
        let mut s = start(vec![one(1, Players, 0)]);
        for n in 0..MAX_OVERRIDES as u32 {
            let ruling = Ruling::Movement(n % 2);
            s.overrule(s.revision(), id(1), ruling, because("x"))
                .unwrap();
        }
        // 500 alternating rulings end on 1.
        let revision = s.revision();
        assert_eq!(
            s.overrule(revision, id(1), Ruling::Movement(30), because("x")),
            Err(SkirmishError::LogFull)
        );
        assert_eq!(s.combatants()[0].remaining_feet, 1);
        assert_eq!(s.revision(), revision);
        assert_eq!(s.overrides()[0].revision, 2);
        s.combatants[0].remaining_feet = 5;
        assert!(s.walk(revision, id(1), at(1, 0)).is_ok());
    }

    #[test]
    fn a_reason_is_one_short_line() {
        assert_eq!(because("  Fell in  ").as_str(), "Fell in");
        assert!(Reason::new(&"é".repeat(MAX_REASON_CHARS)).is_some());
        for bad in ["", " \n ", "two\nlines", "a\u{7}b"] {
            assert!(Reason::new(bad).is_none(), "{bad:?}");
        }
        assert!(Reason::new(&"é".repeat(MAX_REASON_CHARS + 1)).is_none());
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
