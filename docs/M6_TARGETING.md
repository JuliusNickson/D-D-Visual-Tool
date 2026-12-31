# Targeting and effects

The [development plan](DEVELOPMENT_PLAN.md#m6--targeting--effects-week-11) lists the M6 steps. ADR-030 to ADR-035 in the [decision log](DECISIONS.md) record the table rules.

## M6.1 range and sight

The [sight module](../crates/grid-engine/src/surface/sight.rs) has two pure functions. The [targeting API](#targeting-api) uses both.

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

## M6.2 areas and targeting API

The [area module](../crates/grid-engine/src/surface/area.rs) finds the affected cells and the [targeting rules](../crates/combat-core/src/skirmish/targeting.rs) turn them into suggested targets. The [saved combat overlay](#m63-ruler-and-areas) displays their results.

### Shapes

A cell is affected when its center is inside the shape, boundary included, and a straight line from the center of the origin cell reaches it. Walls, closed doors and floors block that line. Crates and tables do not. Only floor cells are returned, including those under props.

| Shape | Geometry |
| --- | --- |
| Sphere | Radius around the center of the origin cell, in straight-line distance |
| Cone | Starts at the origin cell and excludes it. Its width equals the distance from the origin, also vertically |
| Line | Starts at the origin cell and excludes it. One cell wide, on the origin's level |
| Cube | Stands on the origin's level, centered horizontally. An even size reaches one cell further toward +x and +y |

- Shapes use straight-line distance, unlike the 5 ft diagonals of combat distance. A 15 ft diagonal line covers two squares, because the third center is 21 ft away.
- `facing` counts 45° steps from +y toward +x, 0–7. Two steps equal one step of [prop facing](M2_MAP_EDITOR.md).
- Sizes are 5–200 ft in steps of 5.

### Targeting API

Both routes need the [local DM session](../README.md#local-dm-library). Import the generated [types](../shared/protocol.ts).

| Request | Input | Response |
| --- | --- | --- |
| POST `/api/v1/combats/{id}/targeting` | `If-Match` with the current revision and a `TargetingRequest` of up to 1 KiB | `TargetingPreview` |
| GET `/api/v1/combats/{id}/abilities` | None | `CombatAbilities`, the abilities captured when the fight was created |

```json
{
  "combatantId": "f379d74a-f976-46c2-9bda-ca73514221dd",
  "ability": 0,
  "aim": { "kind": "sphere", "origin": { "x": 8, "y": 3, "z": 0 }, "radiusFt": 20 }
}
```

- `aim.kind` is `creature`, `sphere`, `cone`, `line` or `cube`. Use `creature` for a single target or a ruler between two creatures.
- `ability` is an index into that creature's captured abilities. `inRange` compares its one stored range with the distance to the aimed creature or origin. Without an ability it is null.
- The top-level `distanceFt` and `cover` describe the aimed creature or origin, as seen by the acting creature. Each target has its own distance from the acting creature. For an area, target cover is measured from the origin.
- Targets are suggestions. An area lists allies, defeated creatures and the acting creature. Range and total cover are reported and never remove a target.
- A preview works in every phase, spends nothing, and adds no revision or log entry.
- A stale revision returns 412. An origin outside the map, a bad size or facing, or an unknown ability returns 422. An unknown fight or creature returns 404.

Run `cargo test --locked -p grid-engine area`, `cargo test --locked -p combat-core targeting` and the [API tests](../crates/server/tests/library/targeting.rs) with `cargo test --locked -p server --test library targeting`. Add `-- --include-ignored` and `DATABASE_URL` for the saved-fight test.

## M6.3 ruler and areas

Open a [saved fight](M5_COMBAT.md#run-a-fight) and choose **Ruler & areas**. The DM can preview in any phase. While targeting is open, board input aims the template and movement confirmation is hidden.

1. Choose **From** and optionally an **Ability**. The ruler starts from the current turn when available. Choose **To** or pick a creature to see distance and suggested cover. An ability adds the range check from its captured profile.
2. For an area choose **Sphere**, **Cone**, **Line** or **Cube** and set its size. Click the origin or focus the map, aim with the arrow keys, change floors with brackets and press Enter. Rotate a line or cone with F and Shift+F or the rotation buttons. The direction follows the grid as the camera rotates.
3. Filled squares show affected floor cells. A dashed ruler connects the actor and destination when both are visible. The distance label uses the server’s nearest footprint measurement. Filter floors to inspect stacked tiles. The total count and target list include all floors.
4. Diamonds mark checked creatures. Review the list below the map, uncheck an ally or manually add a creature. The DM decides how cover and range affect the outcome. Changing the aim resets manual choices.
5. In active combat choose **Review HP** for a checked creature. Apply damage or roll with the existing controls. Repeat for each recipient. Each accepted command gets its own revision. Choose **Close targeting** or press Escape on the board to return to movement.

Only the confirmed commands persist. The template and manual choices are local to the current turn. Reloading clears them. A stale preview offers **Refresh fight**. Checking a box never writes HP, spends an action or adds a log entry.

### Verify targeting

Run `npm --prefix apps/web run test:e2e -- targeting.spec.ts` for delayed and stale replies at phone width. With the [disposable library](../README.md#local-dm-library) and `VTT_EXPECT_LIBRARY=1`, the same command runs the Lantern Tavern scenario. A 10 ft sphere on the ground at (8, 3) includes the creature there. The balcony shelters the creature 10 ft above. Override the list, damage only the upstairs creature and reload to verify the saved total.
