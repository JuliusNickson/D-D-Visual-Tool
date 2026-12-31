//! Flight between supported landings. Each obstacle occupies its authored elevation.
use super::{BTreeMap, Cell, Crossing, Footprint, Occupants, SurfaceGraph};
use crate::GridBounds;

impl SurfaceGraph {
    /// Supply every floor, including those omitted from walking geometry by solid props.
    /// The stair runs at both elevations were already reserved by the graph constructor.
    pub fn with_airspace(
        mut self,
        bounds: GridBounds,
        floors: impl IntoIterator<Item = Cell>,
    ) -> Self {
        self.air_bounds = Some(bounds);
        self.props
            .extend(floors.into_iter().filter(|p| !self.cells.contains(p)));
        self.solids.extend(&self.props);
        self
    }

    pub(super) fn air_neighbors(
        &self,
        from: Cell,
        size: Footprint,
        occupants: &Occupants,
    ) -> BTreeMap<Cell, Crossing> {
        let Some(bounds) = self.air_bounds else {
            return BTreeMap::new();
        };
        let enters = |to| {
            self.fits(to, size, |p| {
                bounds.contains(p) && !self.solids.contains(&p)
            }) && occupants.allow_passing(to, size)
        };
        let mut result = self.horizontal(from, enters);
        for dz in [-1, 1] {
            let Some(z) = from.z.checked_add(dz) else {
                continue;
            };
            let to = Cell { z, ..from };
            // A floor at the higher anchor separates these two layers. Never
            // descend through it or rise through the underside of a balcony.
            let upper = if dz > 0 { to } else { from };
            if enters(to) && !size.cells(upper).flatten().any(|p| self.cells.contains(&p)) {
                result.insert(to, Crossing::Cardinal);
            }
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const ONE: Footprint = Footprint::SINGLE;
    fn at(x: i32, z: i32) -> Cell {
        Cell { x, y: 0, z }
    }
    fn bounds(width: u32, height: u32) -> GridBounds {
        GridBounds {
            width,
            height,
            min_elevation: 0,
            max_elevation: 2,
        }
    }
    #[test]
    fn air_is_transit_only_and_balconies_cannot_be_crossed_vertically() {
        let start = at(0, 0);
        let balcony = at(0, 1);
        let far = at(2, 0);
        let floors = [start, balcony, far];
        let g = SurfaceGraph::new(floors, [], [])
            .unwrap()
            .with_airspace(bounds(3, 1), floors);
        let empty = Occupants::default();
        let routes = g.flight_routes(start, ONE, 15, &empty).unwrap();
        assert!(routes.path_to(at(1, 0)).is_none());
        assert!(routes.passing().any(|p| p.cell == at(1, 0)));
        assert_eq!(routes.path_to(far).unwrap().last().unwrap().cost_feet, 10);
        let path = routes.path_to(balcony).unwrap();
        assert_eq!(
            path.iter().map(|p| p.cell).collect::<Vec<_>>(),
            [start, at(1, 0), at(1, 1), balcony]
        );
        let back = g.flight_routes(balcony, ONE, 10, &empty).unwrap();
        assert!(back.path_to(start).is_none());
        assert!(routes.passing().all(|p| bounds(3, 1).contains(p.cell)));
        assert!(g.routes(start, ONE, 30).unwrap().path_to(far).is_none());
    }

    #[test]
    fn flight_ignores_difficult_floor_but_still_checks_allies_and_diagonal_corners() {
        let start = at(0, 0);
        let side = at(1, 0);
        let end = at(2, 0);
        let diagonal = Cell { y: 1, ..side };
        let floors = [start, side, end, diagonal, Cell { y: 1, ..start }];
        let g = SurfaceGraph::new(floors, [], [])
            .unwrap()
            .with_difficult([side, end, diagonal])
            .with_airspace(bounds(3, 2), floors);
        let ally = Occupants::default().with_ally(side, ONE);
        let flight = g.flight_routes(start, ONE, 10, &ally).unwrap();
        assert!(flight.path_to(side).is_none());
        assert!(flight.passing().any(|p| p.cell == side));
        assert_eq!(flight.path_to(end).unwrap().last().unwrap().cost_feet, 10);
        assert_eq!(
            flight.path_to(diagonal).unwrap().last().unwrap().cost_feet,
            5
        );
        let enemy = Occupants::default().with_other(side, ONE);
        let blocked = g.flight_routes(start, ONE, 5, &enemy).unwrap();
        assert!(blocked.path_to(diagonal).is_none());
    }

    #[test]
    fn even_one_overhead_tile_blocks_a_wide_creature_from_rising() {
        let low = (0..2).flat_map(|x| (0..2).map(move |y| Cell { x, y, z: 0 }));
        let ceiling = Cell { x: 1, y: 1, z: 1 };
        let g = SurfaceGraph::new(low.chain([ceiling]), [], [])
            .unwrap()
            .with_airspace(bounds(2, 2), []);
        let r = g
            .flight_routes(at(0, 0), Footprint(2), 10, &Occupants::default())
            .unwrap();
        assert_eq!(r.reachable().count(), 0);
        assert_eq!(r.passing().count(), 0);
    }

    #[test]
    fn flight_checks_walls_props_enemies_and_the_whole_landing() {
        let floors = [at(0, 0), at(1, 0), at(2, 0)];
        let air = bounds(3, 1);
        let wall = SurfaceGraph::new(floors, [(floors[0], floors[1])], []).unwrap();
        let prop = SurfaceGraph::new([floors[0], floors[2]], [], []).unwrap();
        let hall = SurfaceGraph::new(floors, [], []).unwrap();
        let enemy = Occupants::default().with_other(floors[1], ONE);
        for (g, creatures) in [
            (wall, Occupants::default()),
            (prop, Occupants::default()),
            (hall, enemy),
        ] {
            let g = g.with_airspace(air, floors);
            let r = g.flight_routes(floors[0], ONE, 20, &creatures).unwrap();
            let path = r.path_to(floors[2]).unwrap();
            assert_eq!(path.last().unwrap().cost_feet, 20);
            assert!(path.iter().any(|p| p.cell == at(1, 1)));
        }
        let cells = (0..4)
            .flat_map(|x| (0..2).map(move |y| Cell { x, y, z: 0 }))
            .filter(|p| (p.x, p.y) != (3, 1))
            .collect::<Vec<_>>();
        let g = SurfaceGraph::new(cells.clone(), [], [])
            .unwrap()
            .with_airspace(bounds(4, 2), cells);
        let r = g
            .flight_routes(floors[0], Footprint(2), 15, &Occupants::default())
            .unwrap();
        assert!(r.path_to(floors[2]).is_none());
        assert!(r.passing().all(|p| p.cell.x < 3 && p.cell.y == 0));
    }
}
