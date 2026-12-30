# Movement and elevation

## M4.1 terrain

The [map validator](../crates/protocol/src/template/validation.rs) records supported cells without solid props, blocked edges and approved slopes. The [server adapter](../crates/server/src/terrain.rs) builds an independent [walking graph](../crates/grid-engine/src/surface.rs) from those results. Editing the original document cannot change a captured graph. Revalidate edited terrain before building a new graph.

- Coordinates are logical cells. One tick of z is 5 ft. A different z always means a different surface, even at the same x and y.
- Anchor a square token at its minimum x and y. Every square of its 1×1 through 4×4 footprint needs support at the same z. Intact walls and closed doors block in either direction. Tokens cannot straddle them. Broken walls and open doors allow movement. Crates and the entire rotated table block placement. Spawn markers leave floor space available.
- A cardinal or diagonal step costs **5 ft**. For a diagonal, both orthogonal routes around the corner must be valid for the whole token, including all four edges and both intermediate placements.
- Many routes tie because diagonals cost the same. Among the cheapest, the server takes the shortest on the map, then the one with the fewest turns, then a fixed coordinate order. A straight line through an ally therefore beats an equally cheap detour.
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

## M4.2 walking exercise

The [route finder](../crates/grid-engine/src/surface/routes.rs) uses Dijkstra search bounded by the remaining allowance. For equal costs it prefers a shorter geometric path, then fewer turns, then a deterministic coordinate order. Each [walk turn](../crates/combat-core/src/walking.rs) owns the terrain, position, footprint, remaining feet, revision and current route tree. A preview reads that tree. A move validates the revision and destination, computes the next range, then replaces all affected state together. Two clients submitting the same revision can spend movement only once.

Difficult terrain doubles the cost of entering a newly covered difficult square. A large token pays once per step even if it enters multiple difficult squares. Keeping a square covered does not charge it again. The Rust graph supports this overlay. The current map format has no difficulty field and the bundled tavern uses normal terrain.

### Other creatures

[Occupants](../crates/grid-engine/src/surface/occupants.rs) are separate from the terrain graph because they change with every move. The mover may cross an ally’s square and may not stop there. An enemy’s square cannot be entered, and an enemy beside a corner blocks the diagonal past it, like a wall. Both checks cover the whole footprint. Passing an ally costs nothing extra.

`Routes::reachable` lists legal destinations. `Routes::passing` lists the squares a route may cross without stopping, which can appear inside a path. Stopping on another creature returns `Occupied` and spends nothing. The walking exercise below still has one walker. The [skirmish](#m43-skirmish) uses these rules.

### Try the API

Start a fresh local API from the repository root with `DATABASE_URL` unset. The exercise uses the existing [local DM session](../README.md#local-dm-library). Keep the API and Vite on loopback. PostgreSQL is optional. Open [Walk practice](http://127.0.0.1:5173/battlefield/walk) to use the [web overlay](../apps/web/src/features/walks).

```sh
VTT_LOCAL_EDITOR=1 cargo run --locked -p server
```

In another terminal, after installing web dependencies and Playwright Chromium, run the [browser contract test](../apps/web/tests/walking-contract.spec.ts). It covers the API and the visible overlay, and starts Vite if needed. Starting a walk replaces the previous exercise in this API process, so add `--workers=1` when using `--repeat-each`. The [scripted tests](../apps/web/tests/walking.spec.ts) cover failures and late replies without an API.

```sh
VTT_EXPECT_WALKS=1 npm --prefix apps/web run test:e2e -- walking-contract.spec.ts
```

In PowerShell, set `$env:VTT_LOCAL_EDITOR = '1'` in the API shell and `$env:VTT_EXPECT_WALKS = '1'` in the test shell before running the same commands without their leading flags.

### Contract

Import the generated [walk types](../shared/protocol.ts). Use the [existing editor transport](../apps/web/src/services/localEditor.ts) for every request. These [routes](../crates/server/src/library/walks.rs) are available only to the enabled local DM. They share no state with the M1 room, read-only M2 comparison or M3 HP exercise. There is one transient walk per API process across tabs. A restart clears it. Start only on explicit user action.

| Request | JSON and preconditions | Response |
| --- | --- | --- |
| `POST /api/v1/walks` | `{"scenario":"lantern_tavern"}` | 201 · `WalkView` for one 1×1 walker at (8, 8, 0) with 30 ft, revision 1 |
| `GET /api/v1/walks/{id}` | No body | 200 · latest `WalkView` |
| `POST /api/v1/walks/{id}/preview` | `{"destination":{"x":8,"y":3,"z":2}}` and current revision | 200 · `WalkPreview` with the same id and revision, no movement spent |
| `POST /api/v1/walks/{id}/move` | Same destination body and current revision | 200 · `WalkAccepted` with the confirmed path and a new `view` |

Pass the revision as the fourth argument to the editor request function. It sends a quoted `If-Match` header. The response ETag is the quoted current revision, including `view.revision` on a successful move. The body limit is 1 KiB. Clients send only the destination. Rust determines the route, cost and new allowance.

- `view.reachable` contains each legal destination once with its minimum `costFeet`. It excludes the origin. At zero remaining feet it is empty.
- Check both floors at (8, 3) from the starting position. Reaching Ground at z = 0 costs 30 ft because the ground route detours around the reserved run. Reaching Balcony at z = 2 costs 25 ft by stairs.
- `path` includes the starting square at cost zero. Each point carries cumulative `costFeet` for that request. Use the last point for the ruler. For the balcony example above the values are **0, 10, 20, 25**. Confirmation leaves **5 ft**. A further move to (9, 3, 2) spends the remainder.
- Validate responses at runtime. Ignore late previews for a previous destination, walk ID or revision. A camera or floor change can hide a point visually without changing its identity, route or cost.
- A 422 rejection covers blocked, unsupported, unchanged and over-budget destinations. Keep the last confirmed view. On 412 fetch the latest view and clear pending previews. On 404 check local access or offer an explicit restart. For a dropped move response, read the current view before retrying. Missing revision returns 428. Malformed requests return 400 and oversized bodies return 413.

Use `cargo test --locked -p server --test library walks::` to test real handlers without a database. Regenerate TypeScript from the workspace root with `cargo run --locked -p protocol --bin export-contract`.

## M4.3 skirmish

A skirmish puts 1–32 saved profiles on a saved map. The [rules](../crates/combat-core/src/skirmish.rs) are pure and the [routes](../crates/server/src/library/skirmishes.rs) are local DM only. It needs PostgreSQL to start, because it copies one map revision and the listed profile revisions. After that it lives in memory. Later edits do not reach it, a new skirmish replaces it and an API restart clears it.

Players are allies of players and enemies are allies of enemies. Width comes from the profile’s `sizeCells`. Each combatant gets independent walking and flight allowances from `speeds.walk` and `speeds.fly`. The roster returns `speedFeet`, `remainingFeet`, `flightSpeedFeet` and `remainingFlightFeet`. The DM may move anyone in any order. Allowances do not refill until M5 adds turns.

| Request | JSON and preconditions | Response |
| --- | --- | --- |
| `POST /api/v1/map-templates/{id}/skirmishes` | `StartSkirmish` with the map revision and a profile, its revision and a square for each combatant | 201 · `SkirmishView` at revision 1 |
| `GET /api/v1/skirmishes/{id}` | No body | 200 · latest `SkirmishView` |
| `GET /api/v1/skirmishes/{id}/combatants/{who}/range` | No body | 200 · `MoveRange` |
| `POST /api/v1/skirmishes/{id}/combatants/{who}/preview` | `WalkIntent` and current revision | 200 · `MovePreview`, nothing spent |
| `POST /api/v1/skirmishes/{id}/combatants/{who}/move` | Same body and current revision | 200 · `MoveAccepted` with the path and every combatant |
| `POST /api/v1/skirmishes/{id}/combatants/{who}/override` | `OverrideIntent` with one change, a reason and the current revision | 200 · `OverrideAccepted` with the log entry and every combatant |

- One revision covers the whole skirmish. Any accepted move makes every older range and preview stale.
- For walking, `passing` lists allied squares that a path can cross. For flight it also includes unsupported air. Check each waypoint against `reachable` and `passing` together. Only `reachable` squares are destinations.
- `position` is the minimum x and y of a wide creature. Draw and pick the full square.
- A move does not return the map again. Keep the `document` from the start or read response.
- Starting returns 409 when the map or a profile has changed, and 422 with a path such as `combatants[2].at` when a creature does not fit or shares a space. A failed start keeps the current skirmish. The body limit is 16 KiB.
- Moves return 422 for an occupied or unreachable square, 412 for a stale revision and 404 for an unknown combatant or replaced skirmish.

### Special movement

These local DM commands use the same skirmish revision as walking. Append each path to `/api/v1/skirmishes/{id}/combatants/{who}`. Every POST takes a JSON body of at most 1 KiB and a quoted `If-Match` header, for example `If-Match: "3"`. See the [generated types](../shared/protocol.ts) and [browser example](../apps/web/tests/skirmish.spec.ts).

| Request | Example body | Preview or result |
| --- | --- | --- |
| `POST /teleport/preview` and `POST /teleport` | `{"destination":{"x":8,"y":3,"z":2},"rangeFeet":30}` | `DisplacementPreview` or `DisplacementAccepted` |
| `POST /force/preview` and `POST /force` | `{"dx":1,"dy":0,"distanceFeet":15}` | `DisplacementPreview` or `DisplacementAccepted` |
| `GET /flight/range` | None | `MoveRange` |
| `POST /flight/preview` and `POST /flight/move` | `{"destination":{"x":8,"y":3,"z":2}}` | `MovePreview` or `MoveAccepted` |

Preview leaves the revision and both balances alone. Confirmation validates the intent again, advances the revision once and returns all combatants. None of these commands creates an override entry. A missing revision returns 428, a stale one 412 and an illegal move 422. After a lost response, fetch the skirmish before attempting another action.

**Teleport.** The DM supplies the ability range (1–1000 whole feet) and decides whether the destination is known or visible. Measure 5 ft times the largest absolute change in x, y or z between anchors. Ignore intervening geometry. The destination must differ from the start and fit the entire creature on free, supported floor.

**Forced movement.** Target the creature being pushed. Each direction component is −1, 0 or 1, with at least one nonzero. Request 5–1000 ft in multiples of 5. Move in a straight line on the current level for 5 ft per step, including diagonals. Stop at the last clear square before any creature, blocked edge, prop, reserved stair or ramp run, drop or map boundary. Apply the full footprint and corner checks on every step. A blocked first step returns 422. A push never turns or triggers a fall.

Both effects leave walking and flight untouched. The response contains `revision` and `result`. The latter reports actual `distanceFeet`, `stoppedEarly` and a `path` of cells including the start. A teleport has only two cells. A 15 ft push with a blocker two squares ahead returns a 5 ft path with `stoppedEarly: true`.

**Flight.** The [air graph](../crates/grid-engine/src/surface/air.rs) allows eight horizontal directions or one vertical tick per step, each costing 5 ft of flight alone. It ignores difficult floor costs. Stay inside the captured map at z = −4 through 8. Walls, props, reserved runs and enemies block their authored layers. A vertical step may never pass through a floor. Horizontal corners and allied transit follow walking rules. Gaps can be crossed, but the whole footprint must land on free floor. Hovering and creature height are outside this prototype.

Read flight paths as cumulative costs beginning at zero. Use `reachable` for landings and the union of `reachable` and `passing` for waypoints. An intermediate air cell may have no map surface. See [ADR-028 and ADR-029](DECISIONS.md) for the table choices and prototype limits.

### DM overrides

An override is a separate command, so a normal move can never skip a rule by accident. It changes one creature in one of two ways ([ADR-027](DECISIONS.md)):

- `place` puts it on any square where it fits. Distance, walls and enemies on the way do not matter, and no movement is spent.
- `movement` sets its remaining walking feet to 0–1000, which may exceed its speed.

A creature still needs supported floor under its whole space and may not share it. Range, routes and occupancy rely on both.

Every override needs a reason of 1–200 characters on one line. The change and its log entry happen together in [combat-core](../crates/combat-core/src/skirmish.rs). `SkirmishView.overrides` lists every entry, oldest first, with the revision it produced and the values before and after. Normal moves are not logged. The log holds 500 entries and refuses more instead of dropping old ones. It lives in memory with the skirmish until M5 stores encounter events. Reasons are DM-only, so a player projection must leave the log out.

A refused override returns 422 and logs nothing. This includes one that changes nothing. Stale revisions return 412. The body limit is 4 KiB.

Run `cargo test --locked -p server --test library skirmish -- --include-ignored` with a disposable `DATABASE_URL`. The [browser contract test](../apps/web/tests/skirmish.spec.ts) is part of the [database browser run](../README.md#live-browser-checks).

### Skirmish screen

Open **Skirmish** at `/battlefield/skirmish`. The [screen](../apps/web/src/features/skirmish) sets up a skirmish, shows its confirmed state and moves its creatures.

1. Choose a saved map. Its id stays in the address.
2. Choose a saved creature, then click a tile for each copy. The keyboard works too: arrows aim, `[` and `]` change floor, Enter places and Delete removes. A wide creature grows toward larger x and y from that tile.
3. Start. Creatures appear at full size with side, position, walking left and, for flyers, flight left. Reloading the tab reopens the skirmish and never starts one.
4. Pick a creature on the map or in the list. Filled tiles are places it can stop. Outlined tiles hold an ally it can pass but not stop on.
5. Point at a tile to see the route and cost, choose it, then confirm. With the keyboard, Enter chooses and Enter again confirms. Escape cancels.
6. Use **How it moves** to switch between **Walk**, **Fly**, **Teleport** and **Push**. Walking and flight left are shown separately. A creature without flight speed shows **Cannot fly**.
   - **Fly** highlights landings and lists waypoints in the air. Open air is not outlined on the map. It spends flight only.
   - **Teleport** takes a range in feet and a tile. The ruler gives the distance. The creature appears there without crossing the map.
   - **Push** takes one of eight directions and a distance in steps of 5 ft. North is toward smaller y. The ruler gives the actual stop and says when the push stops early. The creature slides only that far.
   - Teleport and push spend no movement. Every mode previews first and needs confirmation. Changing creature, mode or input, or any change to the skirmish, drops the preview.
7. For an exception, choose **DM override**. Pick a free tile or **Movement left**, which changes walking only, give a reason and confirm. The **DM overrides** list shows each one, newest first.

A wide creature moves by its tile with the lowest x and y, and the outline shows its whole space. The ruler explains a refused tile. Only a confirmed route is animated. When another tab moved first, or a reply is lost, the screen reads the latest positions, places everyone directly and never resends a move by itself.

The browser checks floor, props and overlap while placing. Rust decides at the start, for example when a wall runs through a wide space, and the refused creature is marked. If the map or a profile changed, **Reload and keep placements** loads the latest versions and marks creatures that no longer fit. Placements are not saved until the skirmish starts, so leaving the page loses them.

### Remaining scope

The M4.2 overlay is merged. Animation of accepted paths is merged. The skirmish API and screen cover occupancy, footprints, saved terrain, movement and logged DM overrides. The server supports [special movement](#special-movement), and its screen controls await review. Climbing and swimming need additional terrain data. Keep future player projections separate from this local DM exercise.
