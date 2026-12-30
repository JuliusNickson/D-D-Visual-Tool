//! Infrastructure-free logical coordinates. The M1 battlefield stays independent of layered terrain.
pub mod surface;
use serde::{Deserialize, Serialize};

pub const FEET_PER_CELL: u32 = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct GridPosition {
    pub x: i32,
    pub y: i32,
    pub z: i32,
}

/// Bounds are inclusive along elevation, half-open on the horizontal plane.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GridBounds {
    pub width: u32,
    pub height: u32,
    pub min_elevation: i32,
    pub max_elevation: i32,
}

impl GridBounds {
    pub fn contains(&self, position: GridPosition) -> bool {
        matches!(u32::try_from(position.x), Ok(x) if x < self.width)
            && matches!(u32::try_from(position.y), Ok(y) if y < self.height)
            && (self.min_elevation..=self.max_elevation).contains(&position.z)
    }
}

/// A flat rectangular surface. Blocked cells are visible on this demo map.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Battlefield {
    pub bounds: GridBounds,
    pub blocked: Vec<GridPosition>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StepError {
    OutsideMap,
    NotCardinal,
    Blocked,
    Occupied,
}

impl Battlefield {
    /// Only accept one orthogonal step. Surface coordinates identify cells
    /// uniquely on this single-level battlefield.
    pub fn check_step(
        &self,
        from: GridPosition,
        to: GridPosition,
        mut occupied: impl Iterator<Item = GridPosition>,
    ) -> Result<(), StepError> {
        if !self.bounds.contains(from) || !self.bounds.contains(to) {
            return Err(StepError::OutsideMap);
        }
        let dx = from.x.abs_diff(to.x);
        let dy = from.y.abs_diff(to.y);
        if from.z != to.z || !matches!((dx, dy), (1, 0) | (0, 1)) {
            return Err(StepError::NotCardinal);
        }
        if self.blocked.contains(&to) {
            return Err(StepError::Blocked);
        }
        if occupied.any(|p| p == to) {
            return Err(StepError::Occupied);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn map_bounds_check_all_axes() {
        let bounds = GridBounds {
            width: 20,
            height: 20,
            min_elevation: -1,
            max_elevation: 2,
        };
        assert!(bounds.contains(GridPosition { x: 0, y: 19, z: -1 }));
        assert!(bounds.contains(GridPosition { x: 19, y: 0, z: 2 }));
        assert!(!bounds.contains(GridPosition { x: 20, y: 0, z: 0 }));
        assert!(!bounds.contains(GridPosition { x: -1, y: 0, z: 0 }));
        assert!(!bounds.contains(GridPosition { x: 0, y: 20, z: 0 }));
        assert!(!bounds.contains(GridPosition { x: 0, y: 0, z: 3 }));
    }

    #[test]
    fn checks_cardinal_steps_and_rejects_invalid_cells() {
        let at = |x, y| GridPosition { x, y, z: 0 };
        let map = Battlefield {
            bounds: GridBounds {
                width: 20,
                height: 20,
                min_elevation: 0,
                max_elevation: 0,
            },
            blocked: vec![at(3, 4)],
        };
        let step = |to| map.check_step(at(3, 3), to, std::iter::once(at(3, 2)));
        assert_eq!(step(at(4, 3)), Ok(()));
        assert_eq!(step(at(2, 3)), Ok(()));
        for to in [at(3, 3), at(4, 4), at(3, 6)] {
            assert_eq!(step(to), Err(StepError::NotCardinal));
        }
        for to in [
            at(-1, 0),
            at(0, 20),
            at(i32::MIN, i32::MAX),
            GridPosition { z: 1, ..at(3, 3) },
        ] {
            assert_eq!(step(to), Err(StepError::OutsideMap));
        }
        assert_eq!(step(at(3, 4)), Err(StepError::Blocked));
        assert_eq!(step(at(3, 2)), Err(StepError::Occupied));
    }
}
