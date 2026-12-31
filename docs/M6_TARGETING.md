# Targeting and effects

The [development plan](DEVELOPMENT_PLAN.md#m6--targeting--effects-week-11) lists the M6 steps. ADR-030 to ADR-033 in the [decision log](DECISIONS.md) record the table rules.

## M6.1 range and sight

The [sight module](../crates/grid-engine/src/surface/sight.rs) has two pure functions. No API or screen uses them yet. M6.2 adds the targeting API.

- `distance_feet` returns the largest coordinate change between the nearest cells of two footprints, times 5 ft. Height counts. Adjacent creatures are 5 ft apart, including diagonally.
- `SurfaceGraph::cover` suggests **none**, **half**, **three-quarters** or **total** cover. Total means no line of sight. The DM confirms any effect.

### How cover is measured

Each cell is a 5-foot cube. The server compares lines between five points in every cell of one footprint and five points in every cell of the other, at mid-height. The answer is the same in both directions.

| Obstacle | Effect on a line |
| --- | --- |
| Intact wall or closed door | Blocks sight on its own level, 5 ft high |
| Broken wall or open door | None |
| Floor, including the floor under a prop | Blocks sight between the levels above and below |
| Stair or ramp run | None, the opening above it is clear |
| Crate or table | Counts toward cover for the whole cube but never hides a target |

- If walls, doors and floors stop every line, cover is total. Otherwise it is half when fewer than half of the lines are obstructed, and three-quarters from half upward.
- A line through a grid corner is open when either way around the corner is open. The end of one wall does not block it. Two walls that meet there do.
- Large creatures use every covered cell, on one level. Creature height is not modeled, and other creatures never add cover.
- A footprint outside the map's airspace has no answer.

Run `cargo test --locked -p grid-engine sight` and `cargo test --locked -p server terrain`.
