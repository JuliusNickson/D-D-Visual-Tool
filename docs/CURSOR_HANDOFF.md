# Cursor handoff

Start with [Next task](PROJECT_STATUS.md#next-task). Check main and open PRs before editing. Coordinate Rust and generated protocol changes with Codex. Keep the [Lantern Tavern scenario](M2_MAP_EDITOR.md#acceptance-scenario--lantern-tavern) as a regression test.

## Special movement controls

**Implemented on `feature/m4-3-special-controls` and awaiting Codex review.** [MoveControls](../apps/web/src/features/skirmish/MoveControls.tsx) holds the mode picker and the teleport and push fields. [useMoves](../apps/web/src/features/skirmish/useMoves.ts) previews and confirms every mode, and [roster.ts](../apps/web/src/features/skirmish/roster.ts) checks each reply against the [server contract](M4_MOVEMENT.md#special-movement). [Real API tests](../apps/web/tests/skirmish.spec.ts) drive the controls. [Scripted tests](../apps/web/tests/special-movement.spec.ts) cover a late preview and reduced motion without a database.

A teleport to a tile the browser already sees as occupied or without clear floor is explained without asking the server. Rust decides every other case. Open air is listed in the route but not outlined on the map.

Acceptance checks:

1. In [Overview](../apps/web/src/features/skirmish/Overview.tsx) show walking and flight remaining separately, including a clear state for creatures without flight. Keep **DM override** separate. Its movement adjustment changes walking alone.
2. Extend [useMoves](../apps/web/src/features/skirmish/useMoves.ts) with explicit modes. For **Teleport**, ask for a range in feet and a destination. For **Push**, select the affected creature, a grid direction and a distance in 5 ft steps. Preview with `localEditor` using the current revision. Show the actual destination and distance, including `stoppedEarly`. Require confirmation before sending the same intent. Neither command spends movement.
3. For **Fly**, use `/flight/range`, `/flight/preview` and `/flight/move`. Extend the [roster validators](../apps/web/src/features/skirmish/roster.ts) for each response. The walking checks assume support. Flight may use `passing` air waypoints without floor. Validate their footprint within the board and z = −4 through 8. Only `reachable` cells are legal landings. Match cumulative costs to the server range and check that only the mover’s flight balance decreases.
4. Discard previews on a new selection, mode, intent or revision. Place a confirmed teleport directly. Animate a push only up to its actual stop and a flight along its accepted path. Respect reduced motion. A 422 keeps the previous state. Reload after 412 or a lost reply without replaying or resending a command.
5. Add keyboard, narrow-screen and real API tests. Cover a partial push, a blocked first step, teleport range, an unsupported landing, an air waypoint, switching modes after spending, stale responses and cancellation. Verify an unchanged override log. Run the [browser checks](../README.md#live-browser-checks) and update [project status](PROJECT_STATUS.md#next-task).

## Movement regression checks

Follow the [M4 sequence](DEVELOPMENT_PLAN.md#m4--movement--elevation-weeks-78). The [walking graph and confirmed costs](M4_MOVEMENT.md) are in Rust. Keep the web preview aligned with the generated contract.

1. **Merged in [PR #16](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/16).** Reviewed [the current renderer](../apps/web/src/engine/Battlefield.tsx), [camera](../apps/web/src/engine/TacticalCamera.tsx) and active-level picking. The hover now follows camera turns and zoom under a still pointer. Preserve the current editor controls.
2. **Covered by PR #16.** [Stacked picking tests](../apps/web/tests/stacked-picking.spec.ts) select and outline (8,3) on Lantern Tavern at 0 and 10 feet in both views through four quarter turns. Selecting a floor cannot imply that it is reachable.
3. **Merged in [PR #19](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/19).** [Walk practice](../apps/web/src/features/walks) adds the ruler and reachable overlay in a separate Lantern Tavern view. It handles tile input through the `TileTool` interface in [Battlefield](../apps/web/src/engine/Battlefield.tsx). Keep editor clicks, saved-map comparison, M3 practice and the live Scout independent.

### Web acceptance checks

- **M4.3 animation is merged in [PR #20](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/20).** A scene token’s `route` holds confirmed cells to walk once. [TokenView](../apps/web/src/engine/TokenView.tsx) glides directly when it is omitted, which the live room relies on. Use direct placement for teleports and recovered positions.
- **The [skirmish screen](M4_MOVEMENT.md#skirmish-screen) moves creatures.** [useMoves](../apps/web/src/features/skirmish/useMoves.ts) holds the range, route, confirmation and DM override. [OverridePanel](../apps/web/src/features/skirmish/OverridePanel.tsx) is the override form. [roster.ts](../apps/web/src/features/skirmish/roster.ts) checks every reply: a stop comes from `reachable`, a waypoint from `reachable` or `passing`, and a move may change only its creature. [Real API tests](../apps/web/tests/skirmish.spec.ts) cover it. [TokenView](../apps/web/src/engine/TokenView.tsx) already centers wide creatures along it. [useTileAim](../apps/web/src/features/walks/useTileAim.ts) and [RouteOverlay](../apps/web/src/features/walks/WalkOverlay.tsx) are shared with Walk practice.
- Read the [endpoint table](M4_MOVEMENT.md#contract) and [working browser example](../apps/web/tests/walking-contract.spec.ts). Import the generated walk types. Use `localEditor()` and runtime validation. A disabled editor leaves offline preview usable.
- Start only when the DM asks. Opening the screen or replaying a React effect must never replace an active walk. Draw the walker at `view.position` and highlights from `view.reachable`. Key each cell by all three coordinates. Exclude overlays from picking.
- Preview the hovered or keyboard-focused destination. Discard stale results when the destination, session or revision changes. Show cumulative feet, destination elevation, and available movement in text. Give an accessible explanation for blocked choices. A floor change or camera turn never spends movement.
- Require explicit confirmation before sending a move. Lock repeat input while pending. Apply the returned view on success. A 422 preserves confirmed state, a 412 needs refresh and a 404 can offer a restart. Animate only the path in an accepted reply. Place every recovered position directly.
- Test both camera modes and four orientations at (8, 3, 2) versus the same x/y on Ground. At (8, 3), verify 30 ft on Ground and 25 ft on Balcony. Confirm the balcony move, check 5 ft remains, then move to (9, 3, 2) to reach zero. Include keyboard-only use, a narrow screen, rejection, cancellation and out-of-order previews. [Real API tests](../apps/web/tests/walking-contract.spec.ts) and [scripted failure tests](../apps/web/tests/walking.spec.ts) cover this list.
- Run the [walk exercise](M4_MOVEMENT.md#try-the-api) and [regression suites](../README.md#live-browser-checks). Update project status with results and remaining work.

## Profiles regression checks

Use the [profile guide](M3_PROFILES.md) and [Playwright scenarios](../apps/web/tests/profiles.spec.ts). Keep the examples available offline. Check two-tab save conflicts and damage A while B and the saved source stay unchanged. The practice panel uses server-confirmed HP. Preserve separate revisions for profiles and practice.

## Maps regression checks

- Work in [features/maps](../apps/web/src/features/maps). Keep drafts independent of saved maps and retain offline editing when the local library is disabled.
- Use the existing geometry checks for placement feedback. Keep the active level in logical coordinates and test a rotated board and a narrow screen.
- Reuse the checked portable document and read-only map preview. Compare a saved revision with an independent test encounter after a door change and a wall move. Never send unsaved edits to the encounter endpoint.
- Run the [browser checks](../README.md#live-browser-checks), including the two opt-in modes separately. Update the status and handoff with actual coverage.

## M1 shared movement acceptance record

**M1 is complete on main at `7ebbf94`.** Preserve both battlefield modes. See [project status](PROJECT_STATUS.md) for verification results.

## What shipped

| Component | Responsibility |
| --- | --- |
| [Scene data](../apps/web/src/engine/sceneData.ts) and [battlefield](../apps/web/src/engine/Battlefield.tsx) | The same renderer and roster consume either the two-level local preview or the flat live snapshot. Only the live route sends moves. |
| [Room socket](../apps/web/src/services/useRoomSocket.ts) and [parser](../apps/web/src/services/roomProtocol.ts) | Open the [demo socket](M1_BACKEND.md), validate incoming messages, request resync and reconnect after close. |
| [Room store](../apps/web/src/stores/roomStore.ts) and [state transitions](../apps/web/src/stores/roomState.ts) | Track one pending request, apply consecutive revisions and replace public state on a snapshot. |
| [Token view](../apps/web/src/engine/TokenView.tsx) | Move the model, selection ring and label toward confirmed positions. Reduced motion snaps to the new position. The tile highlight follows the confirmed cell. |

## Reproduce the live check

Follow the [live browser setup](../README.md#live-browser-checks). Use a fresh API for each run. To try the sequence manually, open [Live room](http://127.0.0.1:5173/battlefield/live) in two independent browser contexts.

1. Both clients start with Scout at `(9, 9, 0)`, Sentry at `(8, 9, 0)` and four blocked cells.
2. In A, select Scout and click `(9, 8, 0)`. Expect a blocked message and unchanged positions. Select Sentry and click an empty neighbor. The client reports that the token cannot move.
3. Select Scout again. Click `(10, 9, 0)` and check both views. In B, rotate the camera, switch to top-down and select Scout on the map.
4. Close B. In A, move Scout to `(10, 10, 0)`. Open a new context and confirm it receives the current position.

## What the tests verify

- [Live Playwright](../apps/web/tests/live-room.spec.ts) runs this sequence with two Chromium contexts. It checks token labels’ `data-cell` values, status text, blocked count and canvas selection. Rejoining uses a new context. Automatic reconnect in an existing tab and animation frames are outside this test.
- [Preview and handshake Playwright](../apps/web/tests/workshop.spec.ts) covers camera controls, selection, elevated picking, narrow layouts and the separate API handshake. Only the handshake and live room tests require `VTT_EXPECT_API=1`.
- [Parser](../apps/web/src/services/roomProtocol.test.ts) and [store](../apps/web/src/stores/roomState.test.ts) tests cover invalid frames, duplicate revisions, old sockets, gaps, rejected moves and a lower snapshot revision after restart.
- [Rust room tests](../crates/server/tests/m1_room.rs) exercise real sockets, including stale and out-of-bounds requests, forbidden Sentry moves, retries, competing commands, resync and rejoining. Run `cargo test --locked -p server --test m1_room` from the repository root.
