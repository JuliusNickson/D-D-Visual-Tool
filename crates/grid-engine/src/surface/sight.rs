//! Combat distance, line of sight and suggested cover between two footprints.
//!
//! Every cell is a 5-foot cube. Barriers fill the side of the cube they were authored on and floors
//! fill its underside. Solid props obstruct a line without hiding what is behind them.
use super::{Cell, Footprint, SurfaceGraph};
use crate::FEET_PER_CELL;

/// Offsets inside a cell, in quarters: the center and four points around it. None lies on a cell
/// boundary, so a line between two samples can cross boundaries but never run along one.
const SAMPLES: [(i128, i128); 5] = [(2, 2), (1, 1), (1, 3), (3, 1), (3, 3)];
const QUARTERS: i128 = 4;

/// A suggestion for the DM, ordered from least to most. It carries no modifier.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Cover {
    None,
    /// Fewer than half of the sampled lines are obstructed.
    Half,
    /// At least half are obstructed, but some line of sight remains.
    ThreeQuarters,
    /// Walls, closed doors or floors stop every line.
    Total,
}

impl Cover {
    pub fn blocks_sight(self) -> bool {
        self == Self::Total
    }
}

/// Largest coordinate change between the nearest cells, including height. Zero means the footprints
/// overlap and 5 means they are adjacent. This is not the cost of walking there.
pub fn distance_feet(a: Cell, a_size: Footprint, b: Cell, b_size: Footprint) -> u32 {
    let gap = |a: i32, b: i32| {
        let (a, b) = (i64::from(a), i64::from(b));
        let after = b - (a + i64::from(a_size.0) - 1);
        let before = a - (b + i64::from(b_size.0) - 1);
        // Two i32 values are never more than u32::MAX apart.
        u32::try_from(after.max(before).max(0)).unwrap_or(u32::MAX)
    };
    gap(a.x, b.x)
        .max(gap(a.y, b.y))
        .max(a.z.abs_diff(b.z))
        .saturating_mul(FEET_PER_CELL)
}

impl SurfaceGraph {
    /// Compare lines between every pair of covered cells. The result is the same in both
    /// directions. `None` when either footprint leaves the airspace, or none was supplied.
    pub fn cover(&self, a: Cell, a_size: Footprint, b: Cell, b_size: Footprint) -> Option<Cover> {
        let bounds = self.air_bounds?;
        let inside = |anchor, size: Footprint| {
            size.cells(anchor)
                .map(|cell| cell.filter(|&c| bounds.contains(c)))
                .collect::<Option<Vec<_>>>()
        };
        let (from, to) = (inside(a, a_size)?, inside(b, b_size)?);
        let (mut lines, mut obstructed, mut visible) = (0u32, 0u32, false);
        for &start in &from {
            for &end in &to {
                for p in SAMPLES {
                    for q in SAMPLES {
                        lines += 1;
                        let open = crosses(start, p, end, q, |a, b| self.sees_across(a, b));
                        visible |= open;
                        let clear = open
                            && crosses(start, p, end, q, |a, b| {
                                self.sees_across(a, b)
                                    && !self.props.contains(&a)
                                    && !self.props.contains(&b)
                            });
                        obstructed += u32::from(!clear);
                    }
                }
            }
        }
        Some(if !visible {
            Cover::Total
        } else if obstructed == 0 {
            Cover::None
        } else if obstructed * 2 < lines {
            Cover::Half
        } else {
            Cover::ThreeQuarters
        })
    }

    /// A single line between two cell centers. Props do not block it.
    pub(super) fn sees_center(&self, a: Cell, b: Cell) -> bool {
        crosses(a, SAMPLES[0], b, SAMPLES[0], |a, b| self.sees_across(a, b))
    }

    /// Whether the face shared by two adjacent cells is open.
    fn sees_across(&self, a: Cell, b: Cell) -> bool {
        if a.z == b.z {
            return !self.blocked(a, b);
        }
        let upper = if a.z > b.z { a } else { b };
        !self.cells.contains(&upper) && !self.props.contains(&upper)
    }
}

/// Follow a straight line and report whether `open` holds for every face it crosses.
fn crosses(
    start: Cell,
    p: (i128, i128),
    end: Cell,
    q: (i128, i128),
    open: impl Fn(Cell, Cell) -> bool,
) -> bool {
    let axis = |from: i32, inset: i128, to: i32, to_inset: i128| {
        let length = (i128::from(to) - i128::from(from)) * QUARTERS + to_inset - inset;
        Axis {
            step: to.cmp(&from) as i32,
            left: to.abs_diff(from),
            // Distance from the first sample to the first boundary in the direction of travel.
            next: if to > from { QUARTERS - inset } else { inset },
            length: length.abs(),
        }
    };
    let mut axes = [
        axis(start.x, p.0, end.x, q.0),
        axis(start.y, p.1, end.y, q.1),
        // Look from mid-height to mid-height.
        axis(start.z, QUARTERS / 2, end.z, QUARTERS / 2),
    ];
    let mut cell = start;
    loop {
        let mut steps = [0; 3];
        let Some(first) = axes
            .iter()
            .filter(|a| a.left > 0)
            .copied()
            .min_by(|a, b| (a.next * b.length).cmp(&(b.next * a.length)))
        else {
            return true;
        };
        // Boundaries reached at exactly the same point form an edge or a corner of the grid.
        for (axis, step) in axes.iter_mut().zip(&mut steps) {
            if axis.left > 0 && axis.next * first.length == first.next * axis.length {
                *step = axis.step;
                axis.left -= 1;
                axis.next += QUARTERS;
            }
        }
        if !passes(cell, steps, &open) {
            return false;
        }
        cell = shift(cell, steps);
    }
}

#[derive(Clone, Copy)]
struct Axis {
    step: i32,
    left: u32,
    next: i128,
    length: i128,
}

/// A line through a corner is open when at least one way around that corner is open. The end of a
/// single wall does not block it. Two walls that meet there do.
fn passes(cell: Cell, steps: [i32; 3], open: &impl Fn(Cell, Cell) -> bool) -> bool {
    let mut remaining = false;
    for axis in 0..3 {
        if steps[axis] == 0 {
            continue;
        }
        remaining = true;
        let mut one = [0; 3];
        one[axis] = steps[axis];
        let mut rest = steps;
        rest[axis] = 0;
        let next = shift(cell, one);
        if open(cell, next) && passes(next, rest, open) {
            return true;
        }
    }
    !remaining
}

// Every shift stays between two cells already inside the airspace.
fn shift(c: Cell, [x, y, z]: [i32; 3]) -> Cell {
    Cell {
        x: c.x + x,
        y: c.y + y,
        z: c.z + z,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::GridBounds;
    const ONE: Footprint = Footprint::SINGLE;
    const TWO: Footprint = Footprint(2);

    fn at(x: i32, y: i32, z: i32) -> Cell {
        Cell { x, y, z }
    }
    fn plane(z: i32) -> impl Iterator<Item = Cell> {
        (0..6).flat_map(move |x| (0..6).map(move |y| at(x, y, z)))
    }
    fn room(
        cells: impl IntoIterator<Item = Cell>,
        walls: &[(Cell, Cell)],
        props: &[Cell],
    ) -> SurfaceGraph {
        let bounds = GridBounds {
            width: 6,
            height: 6,
            min_elevation: 0,
            max_elevation: 3,
        };
        let floors: Vec<_> = cells.into_iter().collect();
        let open = floors.iter().copied().filter(|c| !props.contains(c));
        SurfaceGraph::new(open, walls.iter().copied(), [])
            .unwrap()
            .with_airspace(bounds, floors.iter().copied())
    }
    fn cover(g: &SurfaceGraph, a: Cell, b: Cell) -> Cover {
        let result = g.cover(a, ONE, b, ONE).unwrap();
        assert_eq!(g.cover(b, ONE, a, ONE), Some(result), "{a:?} {b:?}");
        result
    }

    #[test]
    fn distance_uses_the_largest_axis_between_the_nearest_cells() {
        let origin = at(0, 0, 0);
        for (to, feet) in [
            (origin, 0),
            (at(1, 1, 0), 5),
            (at(3, 2, 0), 15),
            (at(1, 0, 4), 20),
            (at(-3, 0, -1), 15),
        ] {
            assert_eq!(distance_feet(origin, ONE, to, ONE), feet);
            assert_eq!(distance_feet(to, ONE, origin, ONE), feet);
        }
        // A 2x2 creature covers x 0 and 1, so the gap depends on the side.
        assert_eq!(distance_feet(origin, TWO, at(3, 0, 0), ONE), 10);
        assert_eq!(distance_feet(origin, TWO, at(-3, 0, 0), ONE), 15);
        assert_eq!(distance_feet(at(3, 0, 0), ONE, origin, TWO), 10);
        assert_eq!(distance_feet(origin, TWO, at(1, 1, 0), TWO), 0);
        assert_eq!(distance_feet(origin, TWO, at(1, 1, 2), TWO), 10);
        let far = (at(i32::MIN, 0, 0), at(i32::MAX, 0, 0));
        assert_eq!(distance_feet(far.0, TWO, far.1, TWO), u32::MAX);
    }

    #[test]
    fn open_floor_gives_no_cover_and_a_wall_across_the_view_gives_total() {
        let open = room(plane(0), &[], &[]);
        for a in plane(0) {
            for b in plane(0) {
                assert_eq!(cover(&open, a, b), Cover::None);
            }
        }
        let walls: Vec<_> = (0..6).map(|y| (at(2, y, 0), at(3, y, 0))).collect();
        let split = room(plane(0), &walls, &[]);
        for a in plane(0) {
            for b in plane(0) {
                assert_eq!(cover(&split, a, b).blocks_sight(), (a.x < 3) != (b.x < 3));
            }
        }
    }

    #[test]
    fn a_wall_end_gives_partial_cover_and_meeting_walls_have_no_gap() {
        let (a, b, c, d) = (at(1, 1, 0), at(2, 1, 0), at(1, 2, 0), at(2, 2, 0));
        let end = room(plane(0), &[(a, b)], &[]);
        assert_eq!(cover(&end, a, b), Cover::Total);
        assert!(matches!(
            cover(&end, a, d),
            Cover::Half | Cover::ThreeQuarters
        ));
        assert_eq!(cover(&end, c, d), Cover::None);
        // Close the four sides of one square. Nothing leaks through its corners.
        let sides = [b, c, at(0, 1, 0), at(1, 0, 0)].map(|side| (a, side));
        let closet = room(plane(0), &sides, &[]);
        for other in plane(0).filter(|&p| p != a) {
            assert_eq!(cover(&closet, a, other), Cover::Total);
        }
    }

    #[test]
    fn floors_separate_levels_and_an_edge_allows_a_view_down() {
        // The upper floor covers x 0 to 2 at 10 feet.
        let balcony = plane(2).filter(|c| c.x < 3);
        let g = room(plane(0).chain(balcony), &[], &[]);
        assert_eq!(cover(&g, at(1, 1, 2), at(1, 1, 0)), Cover::Total);
        assert!(!cover(&g, at(2, 1, 2), at(5, 1, 0)).blocks_sight());
        assert_eq!(cover(&g, at(0, 1, 2), at(3, 1, 0)), Cover::Total);
        // Each wall is one level high and only blocks on its own floor.
        let wall = [(at(1, 1, 0), at(2, 1, 0))];
        let g = room(plane(0).chain(plane(2)), &wall, &[]);
        assert_eq!(cover(&g, at(1, 1, 0), at(2, 1, 0)), Cover::Total);
        assert_eq!(cover(&g, at(1, 1, 2), at(2, 1, 2)), Cover::None);
        // The floor under a prop still separates the levels.
        let g = room([at(1, 1, 0), at(1, 1, 1)], &[], &[at(1, 1, 1)]);
        assert_eq!(cover(&g, at(1, 1, 0), at(1, 1, 2)), Cover::Total);
    }

    #[test]
    fn props_suggest_cover_without_hiding_the_target() {
        let g = room(plane(0), &[], &[at(2, 2, 0)]);
        assert_eq!(cover(&g, at(1, 2, 0), at(3, 2, 0)), Cover::ThreeQuarters);
        assert_eq!(cover(&g, at(1, 0, 0), at(3, 0, 0)), Cover::None);
        // The view from well above clears it.
        assert_eq!(cover(&g, at(2, 3, 3), at(2, 4, 0)), Cover::None);
    }

    #[test]
    fn large_creatures_are_visible_when_any_part_is() {
        let walls = [0, 1].map(|y| (at(2, y, 0), at(3, y, 0)));
        let g = room(plane(0), &walls, &[]);
        let (small, large) = (at(2, 0, 0), at(3, 0, 0));
        assert_eq!(cover(&g, small, large), Cover::Total);
        let partial = g.cover(small, ONE, at(3, 1, 0), TWO).unwrap();
        assert!(matches!(partial, Cover::Half | Cover::ThreeQuarters));
        assert_eq!(g.cover(at(3, 1, 0), TWO, small, ONE), Some(partial));
    }

    #[test]
    fn positions_outside_the_airspace_have_no_answer() {
        let g = room(plane(0), &[], &[]);
        for bad in [
            at(6, 0, 0),
            at(0, -1, 0),
            at(0, 0, 4),
            at(i32::MAX, i32::MIN, 0),
        ] {
            assert_eq!(g.cover(at(0, 0, 0), ONE, bad, ONE), None);
            assert_eq!(g.cover(bad, ONE, at(0, 0, 0), ONE), None);
        }
        assert_eq!(g.cover(at(5, 5, 0), TWO, at(0, 0, 0), ONE), None);
        let unbounded = SurfaceGraph::new(plane(0), [], []).unwrap();
        assert_eq!(unbounded.cover(at(0, 0, 0), ONE, at(1, 0, 0), ONE), None);
    }
}
