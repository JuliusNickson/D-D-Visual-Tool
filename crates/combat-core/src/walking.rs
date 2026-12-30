//! A single walker and its remaining allowance on immutable terrain, among other creatures.
use grid_engine::{
    surface::{Footprint, Occupants, Routes, SurfaceGraph, Waypoint},
    GridPosition,
};

#[derive(Debug, PartialEq, Eq)]
pub enum WalkError {
    UnsupportedStart,
    Stale,
    /// Another creature holds part of the destination. Passing an ally is allowed, stopping is not.
    Occupied,
    Unreachable,
    RevisionExhausted,
}

#[derive(Debug, PartialEq, Eq)]
pub struct WalkTurn {
    terrain: SurfaceGraph,
    occupants: Occupants,
    size: Footprint,
    position: GridPosition,
    remaining_feet: u32,
    revision: i32,
    routes: Routes,
}

impl WalkTurn {
    pub fn start(
        terrain: SurfaceGraph,
        position: GridPosition,
        size: Footprint,
        allowance: u32,
    ) -> Result<Self, WalkError> {
        Self::start_among(terrain, Occupants::default(), position, size, allowance)
    }

    /// `occupants` holds every other creature and must not include the walker.
    pub fn start_among(
        terrain: SurfaceGraph,
        occupants: Occupants,
        position: GridPosition,
        size: Footprint,
        allowance: u32,
    ) -> Result<Self, WalkError> {
        let routes = terrain
            .routes_among(position, size, allowance, &occupants)
            .ok_or(WalkError::UnsupportedStart)?;
        Ok(Self {
            terrain,
            occupants,
            position,
            size,
            remaining_feet: allowance,
            revision: 1,
            routes,
        })
    }

    pub fn position(&self) -> GridPosition {
        self.position
    }
    pub fn remaining_feet(&self) -> u32 {
        self.remaining_feet
    }
    pub fn revision(&self) -> i32 {
        self.revision
    }
    pub fn reachable(&self) -> impl Iterator<Item = Waypoint> + '_ {
        self.routes.reachable()
    }
    /// Cells a route may cross but not end on.
    pub fn passing(&self) -> impl Iterator<Item = Waypoint> + '_ {
        self.routes.passing()
    }

    pub fn preview(
        &self,
        expected: i32,
        destination: GridPosition,
    ) -> Result<Vec<Waypoint>, WalkError> {
        if self.revision != expected {
            return Err(WalkError::Stale);
        }
        // The walker's own square is not occupied by anyone else, so it stays unreachable below.
        if !self.occupants.allow_stopping(destination, self.size) {
            return Err(WalkError::Occupied);
        }
        self.routes
            .path_to(destination)
            .ok_or(WalkError::Unreachable)
    }

    /// The caller supplies only an intent. Never spend a cost from a client preview.
    pub fn walk(
        &mut self,
        expected: i32,
        destination: GridPosition,
    ) -> Result<Vec<Waypoint>, WalkError> {
        let path = self.preview(expected, destination)?;
        let cost = path.last().ok_or(WalkError::Unreachable)?.cost_feet;
        let remaining = self
            .remaining_feet
            .checked_sub(cost)
            .ok_or(WalkError::Unreachable)?;
        let revision = self
            .revision
            .checked_add(1)
            .ok_or(WalkError::RevisionExhausted)?;
        let routes = self
            .terrain
            .routes_among(destination, self.size, remaining, &self.occupants)
            .ok_or(WalkError::Unreachable)?;
        self.routes = routes;
        self.revision = revision;
        self.remaining_feet = remaining;
        self.position = destination;
        Ok(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn at(x: i32) -> GridPosition {
        GridPosition { x, y: 0, z: 0 }
    }
    fn turn() -> WalkTurn {
        let terrain = SurfaceGraph::new((0..9).map(at), [], []).unwrap();
        WalkTurn::start(terrain, at(0), Footprint::SINGLE, 30).unwrap()
    }

    #[test]
    fn split_walk_spends_only_confirmed_cost_and_rejects_stale_or_excess_moves() {
        let mut t = turn();
        let first = t.preview(1, at(2)).unwrap();
        assert_eq!(t, turn());
        assert_eq!(t.walk(1, at(2)).unwrap(), first);
        assert_eq!(
            (t.remaining_feet(), t.position(), t.revision()),
            (20, at(2), 2)
        );
        assert_eq!(t.walk(1, at(3)), Err(WalkError::Stale));
        assert_eq!(t.walk(2, at(7)), Err(WalkError::Unreachable));
        assert_eq!(t.walk(2, at(2)), Err(WalkError::Unreachable));
        assert_eq!(
            (t.remaining_feet(), t.position(), t.revision()),
            (20, at(2), 2)
        );
        assert_eq!(t.walk(2, at(6)).unwrap().last().unwrap().cost_feet, 20);
        assert_eq!(t.reachable().count(), 0);
        assert_eq!(t.walk(3, at(7)), Err(WalkError::Unreachable));
        assert_eq!(
            (t.remaining_feet(), t.position(), t.revision()),
            (0, at(6), 3)
        );
    }

    #[test]
    fn walking_past_an_ally_spends_once_and_stopping_on_anyone_spends_nothing() {
        let terrain = || SurfaceGraph::new((0..9).map(at), [], []).unwrap();
        let others = Occupants::default()
            .with_ally(at(1), Footprint::SINGLE)
            .with_other(at(5), Footprint::SINGLE);
        let start =
            |from| WalkTurn::start_among(terrain(), others.clone(), from, Footprint::SINGLE, 30);
        for held in [at(1), at(5)] {
            assert_eq!(start(held), Err(WalkError::UnsupportedStart));
        }
        let mut t = start(at(0)).unwrap();
        for held in [at(1), at(5)] {
            assert_eq!(t.preview(1, held), Err(WalkError::Occupied));
            assert_eq!(t.walk(1, held), Err(WalkError::Occupied));
        }
        assert_eq!(t.walk(1, at(6)), Err(WalkError::Unreachable));
        assert_eq!(t, start(at(0)).unwrap());
        assert_eq!(t.passing().map(|p| p.cell).collect::<Vec<_>>(), [at(1)]);

        assert_eq!(t.walk(1, at(2)).unwrap().last().unwrap().cost_feet, 10);
        assert_eq!((t.remaining_feet(), t.revision()), (20, 2));
        // Occupancy still applies from the new position, in both directions.
        assert_eq!(t.walk(2, at(1)), Err(WalkError::Occupied));
        assert_eq!(t.walk(2, at(0)).unwrap().last().unwrap().cost_feet, 10);
        assert_eq!((t.remaining_feet(), t.position()), (10, at(0)));
    }

    #[test]
    fn unsupported_start_and_revision_exhaustion_fail_without_spending() {
        assert_eq!(
            WalkTurn::start(SurfaceGraph::default(), at(0), Footprint::SINGLE, 30),
            Err(WalkError::UnsupportedStart)
        );
        let mut t = turn();
        t.revision = i32::MAX;
        assert_eq!(t.walk(i32::MAX, at(1)), Err(WalkError::RevisionExhausted));
        assert_eq!(
            (t.remaining_feet(), t.position(), t.revision()),
            (30, at(0), i32::MAX)
        );
    }
}
