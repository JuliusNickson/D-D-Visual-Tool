# Movement and elevation

## M4.1 terrain

The [map validator](../crates/protocol/src/template/validation.rs) records supported cells without solid props, blocked edges and approved slopes. The [server adapter](../crates/server/src/terrain.rs) builds an independent [walking graph](../crates/grid-engine/src/surface.rs) from those results. Editing the original document cannot change a captured graph. Revalidate edited terrain before building a new graph.

- Coordinates are logical cells. One tick of z is 5 ft. A different z always means a different surface, even at the same x and y.
- Anchor a square token at its minimum x and y. Every square of its 1×1 through 4×4 footprint needs support at the same z. Intact walls and closed doors block in either direction. Tokens cannot straddle them. Broken walls and open doors allow movement. Crates and the entire rotated table block placement. Spawn markers leave floor space available.
- A cardinal or diagonal step costs **5 ft**. For a diagonal, both orthogonal routes around the corner must be valid for the whole token, including all four edges and both intermediate placements.
- Stairs and ramps cost **5 ft per horizontal square traveled**. Each M2 flight spans two squares and costs **10 ft** in either direction. A flight links its two landings. The run between them is reserved, so a walker cannot stop halfway. Each flight is one square wide.
- M1 keeps its flat, cardinal-only Scout demo. Maps still edits terrain and the M2 test encounter remains read-only. This graph handles static floor support. Creature height, headroom, occupancy, special movement and overrides need separate checks.

## Lantern Tavern checks

Use the [validated tavern](../crates/protocol/src/template/tavern.rs) and [stacked picking tests](../apps/web/tests/stacked-picking.spec.ts). Logical z is in ticks.

| From | To | Expected |
| --- | --- | --- |
| (8, 8, 0) | (8, 6, 1) | Lower flight, 10 ft |
| (8, 6, 1) | (8, 4, 2) | Upper flight, 10 ft |
| (8, 4, 2) | (8, 3, 2) | Balcony step, 5 ft |
| (8, 3, 0) | (8, 3, 2) | No direct edge, even when both surfaces are selectable |
| (8, 8, 0) | (8, 7, 0) | Reserved run, no landing |

For the graph and real template adapter run `cargo test --locked -p grid-engine surface` and `cargo test --locked -p server terrain`. Run `npm --prefix apps/web run test:e2e -- stacked-picking.spec.ts` for the two camera modes and four quarter turns.
