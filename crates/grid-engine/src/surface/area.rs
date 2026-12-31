//! Area shapes on the grid. A cell is affected when its center is inside the shape and nothing
//! blocks the line from the center of the origin cell.
use super::{Cell, SurfaceGraph};
use std::collections::BTreeSet;

/// One of eight horizontal directions in 45-degree steps. Zero points along +y and each step turns
/// toward +x, matching the facing of map props.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Facing(u8);

impl Facing {
    pub fn new(eighths: u8) -> Option<Self> {
        (eighths < 8).then_some(Self(eighths))
    }

    fn vector(self) -> (i128, i128) {
        const VECTORS: [(i128, i128); 8] = [
            (0, 1),
            (1, 1),
            (1, 0),
            (1, -1),
            (0, -1),
            (-1, -1),
            (-1, 0),
            (-1, 1),
        ];
        VECTORS[usize::from(self.0)]
    }
}

/// Sizes are in cells. Every boundary is inclusive.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shape {
    /// Centered on the origin cell.
    Sphere { radius: u8 },
    /// Starts at the origin cell and excludes it. As wide as it is far from the origin, also
    /// vertically.
    Cone { length: u8, facing: Facing },
    /// Starts at the origin cell and excludes it. One cell wide and level.
    Line { length: u8, facing: Facing },
    /// Stands on the origin's level, centered horizontally. An even size reaches one cell further
    /// toward +x and +y.
    Cube { size: u8 },
}

impl Shape {
    // Exact integer arithmetic, so a center on the boundary never depends on rounding.
    fn contains(self, origin: Cell, cell: Cell) -> bool {
        let delta = |to: i32, from: i32| i128::from(to) - i128::from(from);
        let (x, y, z) = (
            delta(cell.x, origin.x),
            delta(cell.y, origin.y),
            delta(cell.z, origin.z),
        );
        let squared = x * x + y * y + z * z;
        // Distance along the axis is `along / sqrt(axis)`.
        let directed = |length: u8, facing: Facing| {
            let (dx, dy) = facing.vector();
            let (along, axis) = (x * dx + y * dy, dx * dx + dy * dy);
            let length = i128::from(length);
            (along > 0 && along * along <= length * length * axis).then_some((along, axis))
        };
        match self {
            Self::Sphere { radius } => squared <= i128::from(radius).pow(2),
            Self::Cone { length, facing } => directed(length, facing)
                // Distance from the axis is at most half the distance along it.
                .is_some_and(|(along, axis)| 4 * axis * squared <= 5 * along * along),
            Self::Line { length, facing } => directed(length, facing)
                // Distance from the axis is at most half a cell.
                .is_some_and(|(along, axis)| 4 * (axis * squared - along * along) <= axis),
            Self::Cube { size } => {
                let size = i128::from(size);
                let across = |d: i128| (0..size).contains(&(d + (size - 1) / 2));
                across(x) && across(y) && (0..size).contains(&z)
            }
        }
    }
}

impl SurfaceGraph {
    /// Every affected floor cell, including those under props. Walls, closed doors and floors
    /// shelter what is behind them. `None` when the origin is outside the airspace.
    pub fn area(&self, origin: Cell, shape: Shape) -> Option<BTreeSet<Cell>> {
        if !self.air_bounds?.contains(origin) {
            return None;
        }
        Some(
            self.cells
                .union(&self.props)
                .copied()
                .filter(|&cell| shape.contains(origin, cell) && self.sees_center(origin, cell))
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::GridBounds;

    fn at(x: i32, y: i32, z: i32) -> Cell {
        Cell { x, y, z }
    }
    fn plane(z: i32) -> impl Iterator<Item = Cell> {
        (0..11).flat_map(move |x| (0..11).map(move |y| at(x, y, z)))
    }
    fn field(cells: impl IntoIterator<Item = Cell>, walls: &[(Cell, Cell)]) -> SurfaceGraph {
        let bounds = GridBounds {
            width: 11,
            height: 11,
            min_elevation: 0,
            max_elevation: 4,
        };
        SurfaceGraph::new(cells, walls.iter().copied(), [])
            .unwrap()
            .with_airspace(bounds, [])
    }
    const MID: Cell = Cell { x: 5, y: 5, z: 0 };
    fn facing(n: u8) -> Facing {
        Facing::new(n).unwrap()
    }
    /// Offsets from the middle of an open floor.
    fn offsets(shape: Shape) -> BTreeSet<(i32, i32)> {
        let cells = field(plane(0), &[]).area(MID, shape).unwrap();
        cells.iter().map(|c| (c.x - 5, c.y - 5)).collect()
    }

    #[test]
    fn spheres_include_centers_exactly_on_the_radius() {
        assert_eq!(offsets(Shape::Sphere { radius: 0 }).len(), 1);
        let one = offsets(Shape::Sphere { radius: 1 });
        assert_eq!(one, [(-1, 0), (0, -1), (0, 0), (0, 1), (1, 0)].into());
        let five = offsets(Shape::Sphere { radius: 5 });
        // 3-4-5 lands on the boundary, 4-4 is outside.
        assert!(five.contains(&(3, 4)) && five.contains(&(5, 0)));
        assert!(!five.contains(&(4, 4)) && !five.contains(&(5, 1)));
        assert_eq!(five.len(), 81);
    }

    #[test]
    fn cones_and_lines_match_fixed_cells() {
        let cone = Shape::Cone {
            length: 3,
            facing: facing(2),
        };
        assert_eq!(
            offsets(cone),
            [(1, 0), (2, -1), (2, 0), (2, 1), (3, -1), (3, 0), (3, 1)].into()
        );
        let line = |n| Shape::Line {
            length: 3,
            facing: facing(n),
        };
        assert_eq!(offsets(line(0)), [(0, 1), (0, 2), (0, 3)].into());
        // Length is measured in a straight line: the third diagonal square is 4.2 cells away.
        assert_eq!(offsets(line(1)), [(1, 1), (2, 2)].into());
        assert!(Facing::new(8).is_none());
    }

    #[test]
    fn every_rotation_turns_the_same_shape() {
        // A quarter turn from +y toward +x.
        let turn = |cells: BTreeSet<(i32, i32)>| -> BTreeSet<_> {
            cells.into_iter().map(|(x, y)| (y, -x)).collect()
        };
        for n in 0..8 {
            for length in 1..=5 {
                let shapes = |n: u8| {
                    let facing = facing(n % 8);
                    [
                        Shape::Cone { length, facing },
                        Shape::Line { length, facing },
                    ]
                };
                for (a, b) in shapes(n).into_iter().zip(shapes(n + 2)) {
                    let cells = offsets(a);
                    // The first diagonal center is 1.4 cells away, beyond a length of one.
                    assert_eq!(cells.is_empty(), length == 1 && n % 2 == 1);
                    assert!(!cells.contains(&(0, 0)));
                    assert_eq!(turn(cells), offsets(b));
                }
            }
        }
    }

    #[test]
    fn cubes_have_the_exact_width_and_stand_on_their_level() {
        for size in 1..=5u8 {
            let cells = offsets(Shape::Cube { size });
            assert_eq!(cells.len(), usize::from(size).pow(2));
            assert!(cells.contains(&(0, 0)));
        }
        let two = offsets(Shape::Cube { size: 2 });
        assert_eq!(two, [(0, 0), (0, 1), (1, 0), (1, 1)].into());
        let three = Shape::Cube { size: 3 };
        for (z, inside) in [(-1, false), (0, true), (2, true), (3, false)] {
            assert_eq!(three.contains(MID, at(6, 4, z)), inside);
        }
        let upper = plane(2).filter(|c| c.x > 6);
        let g = field(plane(0).chain(upper), &[]);
        let cells = g.area(MID, Shape::Cube { size: 5 }).unwrap();
        assert!(cells.contains(&at(7, 5, 2)) && cells.contains(&at(3, 5, 0)));
        let raised = g.area(at(8, 5, 2), three).unwrap();
        assert!(!raised.is_empty() && raised.iter().all(|c| c.z == 2));
    }

    #[test]
    fn areas_reach_two_elevations_unless_a_floor_shelters_them() {
        let upper = plane(2).filter(|c| c.x > 6);
        let g = field(plane(0).chain(upper), &[]);
        let ball = g.area(MID, Shape::Sphere { radius: 3 }).unwrap();
        // Two across and two up is 2.8 cells away, three across is 3.6.
        assert!(ball.contains(&at(7, 5, 2)) && !ball.contains(&at(8, 5, 2)));
        let cone = Shape::Cone {
            length: 5,
            facing: facing(2),
        };
        let from = at(3, 5, 0);
        let cone = g.area(from, cone).unwrap();
        assert!(cone.contains(&at(7, 5, 2)) && cone.contains(&at(8, 5, 0)));
        // From underneath, the floor blocks the way up.
        let below = g.area(at(9, 5, 0), Shape::Sphere { radius: 3 }).unwrap();
        assert!(below.contains(&at(9, 5, 0)) && !below.contains(&at(9, 5, 2)));
    }

    #[test]
    fn walls_shelter_cells_and_openings_let_the_area_through() {
        let wall: Vec<_> = (0..11).map(|y| (at(5, y, 0), at(6, y, 0))).collect();
        let ball = Shape::Sphere { radius: 4 };
        let closed = field(plane(0), &wall).area(MID, ball).unwrap();
        assert!(closed.contains(&at(1, 5, 0)));
        assert!(closed.iter().all(|c| c.x < 6));
        // Opening the door straight ahead exposes what lies in line with it.
        let door: Vec<_> = wall.into_iter().filter(|w| w.0.y != 5).collect();
        let open = field(plane(0), &door).area(MID, ball).unwrap();
        assert!(open.contains(&at(9, 5, 0)) && !open.contains(&at(6, 8, 0)));
    }

    #[test]
    fn props_do_not_shelter_and_bad_origins_have_no_answer() {
        let crate_at = at(6, 5, 0);
        let bounds = GridBounds {
            width: 11,
            height: 11,
            min_elevation: 0,
            max_elevation: 4,
        };
        let g = SurfaceGraph::new(plane(0).filter(|&c| c != crate_at), [], [])
            .unwrap()
            .with_airspace(bounds, plane(0));
        let cells = g.area(MID, Shape::Sphere { radius: 2 }).unwrap();
        assert!(cells.contains(&crate_at) && cells.contains(&at(7, 5, 0)));
        for bad in [at(11, 0, 0), at(0, 0, 5), at(i32::MIN, i32::MAX, 0)] {
            assert_eq!(g.area(bad, Shape::Sphere { radius: 255 }), None);
        }
        // Largest inputs stay bounded by the floor.
        let all = g.area(MID, Shape::Sphere { radius: 255 }).unwrap();
        assert_eq!(all.len(), 121);
    }
}
