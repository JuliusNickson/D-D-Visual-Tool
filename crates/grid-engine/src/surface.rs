//! Supported movement on sparse floors and flight through bounded airspace.
mod air;
mod area;
mod occupants;
mod routes;
mod sight;
use crate::{GridPosition as Cell, FEET_PER_CELL};
pub use area::{Facing, Shape};
pub use occupants::Occupants;
pub use routes::{Routes, Waypoint};
pub use sight::{distance_feet, Cover};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Footprint(u8);

impl Footprint {
    pub const SINGLE: Self = Self(1);

    /// Square token, anchored at the minimum x and y on its floor.
    pub fn square(width: u8) -> Option<Self> {
        (1..=4).contains(&width).then_some(Self(width))
    }

    /// Every covered cell, or `None` for a cell past the edge of the coordinate range.
    pub fn cells(self, anchor: Cell) -> impl Iterator<Item = Option<Cell>> {
        let width = i32::from(self.0);
        (0..width).flat_map(move |x| (0..width).map(move |y| offset(anchor, x, y)))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Crossing {
    Cardinal,
    Diagonal,
    Slope,
}

impl Crossing {
    pub fn feet(self) -> u32 {
        match self {
            Self::Cardinal | Self::Diagonal => FEET_PER_CELL,
            // Each M2 flight covers two squares between landings.
            Self::Slope => 2 * FEET_PER_CELL,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct InvalidFlight {
    pub lower: Cell,
    pub upper: Cell,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct SurfaceGraph {
    cells: BTreeSet<Cell>,
    difficult: BTreeSet<Cell>,
    air_bounds: Option<crate::GridBounds>,
    solids: BTreeSet<Cell>,
    /// The solids that stand on a floor, unlike the open run above a stair.
    props: BTreeSet<Cell>,
    barriers: BTreeSet<(Cell, Cell)>,
    slopes: BTreeMap<Cell, BTreeSet<Cell>>,
}

fn boundary(a: Cell, b: Cell) -> (Cell, Cell) {
    (a.min(b), a.max(b))
}

fn offset(c: Cell, dx: i32, dy: i32) -> Option<Cell> {
    Some(Cell {
        x: c.x.checked_add(dx)?,
        y: c.y.checked_add(dy)?,
        ..c
    })
}

impl SurfaceGraph {
    /// Input cells already exclude solid props. Flights have one reserved
    /// intermediate square on each floor and a clear entrance at both ends.
    pub fn new(
        cells: impl IntoIterator<Item = Cell>,
        barriers: impl IntoIterator<Item = (Cell, Cell)>,
        flights: impl IntoIterator<Item = (Cell, Cell)>,
    ) -> Result<Self, InvalidFlight> {
        let mut graph = Self {
            cells: cells.into_iter().collect(),
            barriers: barriers.into_iter().map(|(a, b)| boundary(a, b)).collect(),
            ..Self::default()
        };
        let mut runs = BTreeSet::new();
        for (lower, upper) in flights {
            if lower.z.checked_add(1) != Some(upper.z)
                || !matches!(
                    (lower.x.abs_diff(upper.x), lower.y.abs_diff(upper.y)),
                    (0, 2) | (2, 0)
                )
            {
                return Err(InvalidFlight { lower, upper });
            }
            for (a, b) in [(lower, upper), (upper, lower)] {
                // The shape check above bounds each difference to two.
                let run = Cell {
                    x: a.x + (b.x - a.x) / 2,
                    y: a.y + (b.y - a.y) / 2,
                    ..a
                };
                if !graph.cells.contains(&a)
                    || graph.cells.contains(&run)
                    || !runs.insert(run)
                    || graph.barriers.contains(&boundary(a, run))
                {
                    return Err(InvalidFlight { lower, upper });
                }
                graph.slopes.entry(a).or_default().insert(b);
            }
        }
        graph.solids = runs;
        Ok(graph)
    }

    /// A token may neither overhang a hole nor straddle a blocking edge.
    pub fn supports(&self, anchor: Cell, size: Footprint) -> bool {
        self.fits(anchor, size, |cell| self.cells.contains(&cell))
    }

    fn fits(&self, anchor: Cell, size: Footprint, clear: impl Fn(Cell) -> bool) -> bool {
        let width = i32::from(size.0);
        for x in 0..width {
            for y in 0..width {
                let Some(cell) = offset(anchor, x, y) else {
                    return false;
                };
                let left = || Cell {
                    x: cell.x - 1,
                    ..cell
                };
                let above = || Cell {
                    y: cell.y - 1,
                    ..cell
                };
                if !clear(cell)
                    || (x > 0 && self.blocked(cell, left()))
                    || (y > 0 && self.blocked(cell, above()))
                {
                    return false;
                }
            }
        }
        true
    }

    /// Raise or remove one barrier, such as a door that closes or opens.
    pub fn set_barrier(&mut self, (a, b): (Cell, Cell), blocks: bool) {
        if blocks {
            self.barriers.insert(boundary(a, b));
        } else {
            self.barriers.remove(&boundary(a, b));
        }
    }

    /// Whether a floor exists here, including under a solid prop. Props need [`Self::with_airspace`].
    pub fn has_floor(&self, cell: Cell) -> bool {
        self.cells.contains(&cell) || self.props.contains(&cell)
    }

    pub fn floor_count(&self) -> usize {
        self.cells.len() + self.props.len()
    }

    /// Whether a stair or ramp starts or ends here.
    pub fn is_landing(&self, cell: Cell) -> bool {
        self.slopes.contains_key(&cell)
    }

    /// Open a hole. Anything solid on this square goes with it. Never remove a landing.
    pub fn remove_floor(&mut self, cell: Cell) {
        self.clear_prop(cell);
        self.cells.remove(&cell);
        self.difficult.remove(&cell);
    }

    /// Remove a solid prop and leave its floor walkable.
    pub fn clear_prop(&mut self, cell: Cell) {
        if self.props.remove(&cell) {
            self.solids.remove(&cell);
            self.cells.insert(cell);
        }
    }

    fn blocked(&self, a: Cell, b: Cell) -> bool {
        self.barriers.contains(&boundary(a, b))
    }

    /// Deterministic adjacency independent of file order, camera and renderer.
    pub fn neighbors(&self, from: Cell, size: Footprint) -> BTreeMap<Cell, Crossing> {
        self.neighbors_among(from, size, &Occupants::default())
    }

    /// Adjacency around other creatures. A neighbor may still be a square the mover can only pass.
    fn neighbors_among(
        &self,
        from: Cell,
        size: Footprint,
        occupants: &Occupants,
    ) -> BTreeMap<Cell, Crossing> {
        if !self.supports(from, size) {
            return BTreeMap::new();
        }
        let mut result = self.horizontal(from, |to| {
            self.supports(to, size) && occupants.allow_passing(to, size)
        });
        // M2 flights are one cell wide. No squeezing or automatic climbing.
        if size == Footprint::SINGLE {
            for &to in self.slopes.get(&from).into_iter().flatten() {
                if occupants.allow_passing(to, size) {
                    result.insert(to, Crossing::Slope);
                }
            }
        }
        result
    }

    /// Walking, pushing and flying check both paths around a horizontal corner.
    fn horizontal(&self, from: Cell, enters: impl Fn(Cell) -> bool) -> BTreeMap<Cell, Crossing> {
        let mut result = BTreeMap::new();
        for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            let Some(to) = offset(from, dx, dy) else {
                continue;
            };
            // For wider footprints every crossed edge is internal to either
            // the source or the destination. Singles cross the boundary here.
            if !self.blocked(from, to) && enters(to) {
                result.insert(to, Crossing::Cardinal);
            }
        }
        // Require both orthogonal routes around the corner, including
        // both edges into the destination and the full intermediate footprints.
        for (dx, dy) in [(1, 1), (-1, 1), (1, -1), (-1, -1)] {
            let Some(to) = offset(from, dx, dy) else {
                continue;
            };
            let via_x = Cell { y: from.y, ..to };
            let via_y = Cell { x: from.x, ..to };
            if result.contains_key(&via_x)
                && result.contains_key(&via_y)
                && !self.blocked(via_x, to)
                && !self.blocked(via_y, to)
                && enters(to)
            {
                result.insert(to, Crossing::Diagonal);
            }
        }
        result
    }

    /// Straight, level push. Unlike walking, even allies block the swept footprint.
    pub fn push_path(
        &self,
        start: Cell,
        size: Footprint,
        others: &Occupants,
        dx: i32,
        dy: i32,
        steps: u32,
    ) -> Vec<Cell> {
        let mut path = vec![start];
        if !(-1..=1).contains(&dx)
            || !(-1..=1).contains(&dy)
            || (dx, dy) == (0, 0)
            || !self.supports(start, size)
            || !others.allow_stopping(start, size)
        {
            return path;
        }
        let mut from = start;
        for _ in 0..steps {
            let Some(to) = offset(from, dx, dy) else {
                break;
            };
            let clear = |p| self.supports(p, size) && others.allow_stopping(p, size);
            if !self.horizontal(from, clear).contains_key(&to) {
                break;
            }
            path.push(to);
            from = to;
        }
        path
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const ONE: Footprint = Footprint::SINGLE;

    fn at(x: i32, y: i32) -> Cell {
        Cell { x, y, z: 0 }
    }
    fn square(n: i32) -> impl Iterator<Item = Cell> {
        (0..n).flat_map(move |x| (0..n).map(move |y| at(x, y)))
    }

    #[test]
    fn removed_floors_and_props_match_a_graph_built_without_them() {
        let bounds = crate::GridBounds {
            width: 4,
            height: 4,
            min_elevation: 0,
            max_elevation: 1,
        };
        let build = |walkable: &[Cell], floors: &[Cell]| {
            SurfaceGraph::new(walkable.iter().copied(), [], [])
                .unwrap()
                .with_airspace(bounds, floors.iter().copied())
        };
        let (a, b, c) = (at(0, 0), at(1, 0), at(2, 0));
        // Props stand on b and c.
        let mut g = build(&[a], &[a, b, c]);
        assert!(g.has_floor(b) && !g.supports(b, ONE));
        g.clear_prop(b);
        assert_eq!(g, build(&[a, b], &[a, b, c]));
        g.clear_prop(b);
        g.remove_floor(c);
        assert_eq!(g, build(&[a, b], &[a, b]));
        g.remove_floor(b);
        assert_eq!(g, build(&[a], &[a]));
        assert_eq!(g.floor_count(), 1);
        assert!(!g.has_floor(b));
    }

    #[test]
    fn all_four_corner_edges_and_both_side_cells_must_be_clear() {
        let (a, b, c, d) = (at(0, 0), at(1, 0), at(0, 1), at(1, 1));
        let open = SurfaceGraph::new(square(2), [], []).unwrap();
        let steps = open.neighbors(a, ONE);
        assert_eq!(steps[&b], Crossing::Cardinal);
        assert_eq!(steps[&d], Crossing::Diagonal);
        assert_eq!(steps[&b].feet(), 5);
        assert_eq!(steps[&d].feet(), 5);
        for edge in [(a, b), (c, a), (b, d), (d, c)] {
            let g = SurfaceGraph::new(square(2), [edge], []).unwrap();
            for (from, to) in [(a, d), (d, a), edge, (edge.1, edge.0)] {
                assert!(!g.neighbors(from, ONE).contains_key(&to));
            }
        }
        for hole in [b, c] {
            let g = SurfaceGraph::new(square(2).filter(|&p| p != hole), [], []).unwrap();
            assert!(!g.neighbors(a, ONE).contains_key(&d));
        }
    }

    #[test]
    fn wide_footprints_check_internal_edges_support_and_swept_corners() {
        for width in [0, 5, 255] {
            assert!(Footprint::square(width).is_none());
        }
        for width in 2..=4 {
            let size = Footprint::square(width).unwrap();
            let n = i32::from(width);
            let origin = at(0, 0);
            let open = SurfaceGraph::new(square(n + 1), [], []).unwrap();
            assert!(open.neighbors(origin, size).contains_key(&at(1, 1)));
            assert!(!open.supports(at(2, 0), size));
            let barrier = (at(n - 1, 0), at(n, 0));
            let wall = SurfaceGraph::new(square(n + 1), [barrier], []).unwrap();
            let hole = SurfaceGraph::new(square(n + 1).filter(|&p| p != at(n, 0)), [], []).unwrap();
            for g in [wall, hole] {
                assert!(g.supports(origin, size));
                assert!(g.supports(at(1, 1), size));
                assert!(!g.supports(at(1, 0), size));
                assert!(g.neighbors(at(1, 0), size).is_empty());
                assert_eq!(
                    g.neighbors(origin, size),
                    BTreeMap::from([(at(0, 1), Crossing::Cardinal)])
                );
            }
        }
    }

    #[test]
    fn only_explicit_clear_single_width_flights_change_level() {
        let a = at(0, 0);
        let b = Cell { x: 2, y: 0, z: 1 };
        let below = at(2, 0);
        let cells = [a, b, below];
        let graph = SurfaceGraph::new(cells, [], [(a, b)]).unwrap();
        assert_eq!(graph.neighbors(a, ONE)[&b], Crossing::Slope);
        assert_eq!(graph.neighbors(b, ONE)[&a].feet(), 10);
        assert!(graph.neighbors(below, ONE).is_empty());
        assert!(SurfaceGraph::new(cells, [], [])
            .unwrap()
            .neighbors(a, ONE)
            .is_empty());
        assert!(SurfaceGraph::new([a], [], [(a, b)]).is_err());
        assert!(SurfaceGraph::new(cells, [], [(a, below)]).is_err());
        assert!(SurfaceGraph::new(cells, [], [(a, b), (a, b)]).is_err());
        assert!(SurfaceGraph::new([a, b, at(1, 0)], [], [(a, b)]).is_err());
        assert!(SurfaceGraph::new(cells, [(at(1, 0), a)], [(a, b)]).is_err());
        assert!(SurfaceGraph::new(cells, [(b, Cell { x: 1, ..b })], [(a, b)]).is_err());
        let lower = at(2, 0);
        let upper = Cell { x: 0, y: 0, z: 1 };
        let cells = square(2).flat_map(|p| [Cell { x: p.x + 2, ..p }, Cell { z: 1, ..p }]);
        // At this orientation the upper run occupies (1,0,1), so a 2x2
        // cannot be supported at that landing even before checking the width.
        let cells = cells.filter(|p| *p != Cell { x: 1, y: 0, z: 1 });
        let g = SurfaceGraph::new(cells, [], [(lower, upper)]).unwrap();
        assert!(g.supports(lower, Footprint(2)));
        assert!(!g.neighbors(lower, Footprint(2)).contains_key(&upper));
    }

    #[test]
    fn extreme_coordinates_never_wrap_to_another_floor_or_map_edge() {
        let a = at(i32::MAX, i32::MIN);
        let b = at(i32::MIN, i32::MIN);
        let graph = SurfaceGraph::new([a, b], [], []).unwrap();
        assert!(graph.neighbors(a, ONE).is_empty());
        assert!(graph.neighbors(b, ONE).is_empty());
        assert!(!graph.supports(a, Footprint(2)));
        assert!(SurfaceGraph::new([a, b], [], [(a, b)]).is_err());
        let high = Cell { z: i32::MAX, ..a };
        assert!(SurfaceGraph::new([high, b], [], [(high, b)]).is_err());
    }
}
