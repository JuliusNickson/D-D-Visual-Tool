# Cursor handoff

Start with [Next task](PROJECT_STATUS.md#next-task). Check main and open PRs before editing. Coordinate Rust and generated protocol changes with Codex. Keep the [Lantern Tavern scenario](M2_MAP_EDITOR.md#acceptance-scenario--lantern-tavern) as a regression test.

## Next web work — M4 movement

Follow the [M4 sequence](DEVELOPMENT_PLAN.md#m4--movement--elevation-weeks-78). The [walking graph and confirmed costs](M4_MOVEMENT.md) are in Rust. Keep the web preview aligned with the generated contract.

1. **Merged in [PR #16](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/16).** Reviewed [the current renderer](../apps/web/src/engine/Battlefield.tsx), [camera](../apps/web/src/engine/TacticalCamera.tsx) and active-level picking. The hover now follows camera turns and zoom under a still pointer. Preserve the current editor controls.
2. **Covered by PR #16.** [Stacked picking tests](../apps/web/tests/stacked-picking.spec.ts) select and outline (8,3) on Lantern Tavern at 0 and 10 feet in both views through four quarter turns. Selecting a floor cannot imply that it is reachable.
3. **Waiting for Codex.** Once a generated path contract exists, draw the route and reachable cells from logical coordinates. Show cost in feet and provide text feedback for a rejected destination. Let Rust decide legality and remaining movement. Keep the M1 shared Scout demo working.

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
