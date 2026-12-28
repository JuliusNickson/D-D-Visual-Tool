//! Infrastructure-free logical coordinates. Movement rules begin in M1.
use serde::{Deserialize, Serialize};

pub const FEET_PER_CELL: u32 = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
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
}
