//! Creatures standing on the terrain. They change every move, so they stay out of the graph.
use super::{Cell, Footprint};
use std::collections::BTreeSet;

/// Every creature except the one that is moving.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Occupants {
    allies: BTreeSet<Cell>,
    others: BTreeSet<Cell>,
}

impl Occupants {
    /// The mover may pass through this creature but never stop on it.
    pub fn with_ally(mut self, anchor: Cell, size: Footprint) -> Self {
        self.allies.extend(size.cells(anchor).flatten());
        self
    }

    /// The mover may neither enter this creature's space nor cut a corner past it.
    pub fn with_other(mut self, anchor: Cell, size: Footprint) -> Self {
        self.others.extend(size.cells(anchor).flatten());
        self
    }

    /// True when no part of the footprint enters a space it may not even pass through.
    pub(super) fn allow_passing(&self, anchor: Cell, size: Footprint) -> bool {
        self.others.is_empty()
            || !size
                .cells(anchor)
                .flatten()
                .any(|c| self.others.contains(&c))
    }

    /// True when the whole footprint is free, so a creature may end its move here.
    pub fn allow_stopping(&self, anchor: Cell, size: Footprint) -> bool {
        self.allow_passing(anchor, size)
            && !size
                .cells(anchor)
                .flatten()
                .any(|c| self.allies.contains(&c))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::surface::{Routes, SurfaceGraph};
    const ONE: Footprint = Footprint::SINGLE;
    const TWO: Footprint = Footprint(2);

    fn at(x: i32, y: i32) -> Cell {
        Cell { x, y, z: 0 }
    }
    fn floor(width: i32, depth: i32) -> SurfaceGraph {
        let cells = (0..width).flat_map(|x| (0..depth).map(move |y| at(x, y)));
        SurfaceGraph::new(cells, [], []).unwrap()
    }
    fn stops(routes: &Routes) -> Vec<Cell> {
        routes.reachable().map(|p| p.cell).collect()
    }

    #[test]
    fn a_corridor_can_be_crossed_through_an_ally_but_not_an_enemy() {
        let hall = floor(4, 1);
        let ally = Occupants::default().with_ally(at(1, 0), ONE);
        let routes = hall.routes_among(at(0, 0), ONE, 30, &ally).unwrap();
        assert_eq!(stops(&routes), [at(2, 0), at(3, 0)]);
        assert!(routes.path_to(at(1, 0)).is_none());
        // The route still shows the square that was passed through, at no extra cost.
        let path = routes.path_to(at(2, 0)).unwrap();
        assert_eq!(
            path.iter()
                .map(|p| (p.cell, p.cost_feet))
                .collect::<Vec<_>>(),
            [(at(0, 0), 0), (at(1, 0), 5), (at(2, 0), 10)]
        );
        assert_eq!(
            routes
                .passing()
                .map(|p| (p.cell, p.cost_feet))
                .collect::<Vec<_>>(),
            [(at(1, 0), 5)]
        );

        let enemy = Occupants::default().with_other(at(1, 0), ONE);
        let routes = hall.routes_among(at(0, 0), ONE, 30, &enemy).unwrap();
        assert!(stops(&routes).is_empty());
        assert_eq!(routes.passing().count(), 0);
    }

    #[test]
    fn a_budget_that_ends_on_an_ally_does_not_reach_it() {
        let ally = Occupants::default().with_ally(at(1, 0), ONE);
        let routes = floor(4, 1).routes_among(at(0, 0), ONE, 5, &ally).unwrap();
        assert!(stops(&routes).is_empty());
    }

    #[test]
    fn an_enemy_blocks_the_corner_beside_it_and_an_ally_does_not() {
        let room = floor(2, 2);
        let corner = |o: Occupants| {
            let routes = room.routes_among(at(0, 0), ONE, 30, &o).unwrap();
            routes
                .path_to(at(1, 1))
                .map(|p| p.last().unwrap().cost_feet)
        };
        assert_eq!(corner(Occupants::default()), Some(5));
        assert_eq!(
            corner(Occupants::default().with_ally(at(1, 0), ONE)),
            Some(5)
        );
        assert_eq!(
            corner(Occupants::default().with_other(at(1, 0), ONE)),
            Some(10)
        );
    }

    #[test]
    fn large_footprints_need_every_square_free_to_stop_and_no_enemy_to_pass() {
        let hall = floor(7, 2);
        // One creature covering a single corner of the hall affects the whole 2x2 token.
        let ally = Occupants::default().with_ally(at(3, 1), ONE);
        let routes = hall.routes_among(at(0, 0), TWO, 60, &ally).unwrap();
        assert_eq!(stops(&routes), [at(1, 0), at(4, 0), at(5, 0)]);
        let enemy = Occupants::default().with_other(at(3, 1), ONE);
        let routes = hall.routes_among(at(0, 0), TWO, 60, &enemy).unwrap();
        assert_eq!(stops(&routes), [at(1, 0)]);
        // A small mover treats every square of a large creature as occupied.
        let large = Occupants::default().with_ally(at(2, 0), TWO);
        let routes = hall.routes_among(at(0, 0), ONE, 60, &large).unwrap();
        for held in [at(2, 0), at(3, 0), at(2, 1), at(3, 1)] {
            assert!(routes.path_to(held).is_none());
        }
        assert!(routes.path_to(at(4, 1)).is_some());
    }

    #[test]
    fn occupants_only_affect_their_own_floor() {
        let above = Cell { z: 1, ..at(1, 0) };
        let o = Occupants::default().with_other(above, ONE);
        let routes = floor(3, 1).routes_among(at(0, 0), ONE, 30, &o).unwrap();
        assert_eq!(stops(&routes), [at(1, 0), at(2, 0)]);
    }

    #[test]
    fn a_flight_landing_follows_the_same_rule() {
        let top = Cell { x: 2, y: 0, z: 1 };
        let past = Cell { x: 3, ..top };
        let g = SurfaceGraph::new([at(0, 0), top, past], [], [(at(0, 0), top)]).unwrap();
        let ally = Occupants::default().with_ally(top, ONE);
        let routes = g.routes_among(at(0, 0), ONE, 30, &ally).unwrap();
        assert_eq!(stops(&routes), [past]);
        let enemy = Occupants::default().with_other(top, ONE);
        let routes = g.routes_among(at(0, 0), ONE, 30, &enemy).unwrap();
        assert!(stops(&routes).is_empty());
    }

    #[test]
    fn a_shared_start_is_rejected_and_an_empty_room_is_unchanged() {
        let g = floor(4, 3);
        let here = Occupants::default().with_ally(at(0, 0), ONE);
        assert!(g.routes_among(at(0, 0), ONE, 30, &here).is_none());
        assert_eq!(
            g.routes_among(at(0, 0), TWO, 30, &Occupants::default()),
            g.routes(at(0, 0), TWO, 30)
        );
    }
}
