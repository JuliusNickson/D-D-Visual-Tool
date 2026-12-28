# Cursor’s M1 task · shared movement

**Status** — Complete. The live room is at `/battlefield/live`. Keep this file as the acceptance record. The next milestone is M2 in [the development plan](DEVELOPMENT_PLAN.md).

**Goal** — Select the Scout in browser A, click the adjacent cell to the east, and see the same confirmed movement in browsers A and B. A rejected move leaves both tokens in place. Reloading B restores the current room.

Work in `apps/web`. Keep the preview available for offline development. Defer the editor, character creation, combat mechanics and new art until shared movement works.

## 1. Start from the right code

Read [project status](PROJECT_STATUS.md) and inspect `git status --short --branch`. Use a fresh branch based on updated main, such as `feature/m1-live-room`. Keep local changes intact.

- The preview was merged in [#2](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/2). Reuse its renderer and camera.
- The demo backend comes from [#1](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/1). Check for `crates/server/src/room.rs`, `shared/protocol.ts`, `shared/demo-snapshot.json` and `docs/M1_BACKEND.md`.
- If those files are absent, first decouple the preview data from the renderer and test it. For live integration, include the reviewed backend branch in your own integration branch or use updated main once #1 lands. Keep backend changes out of the frontend diff. Do not copy generated files, duplicate DTOs or merge into main as part of this task.
- Follow the [backend guide at the reviewed commit](https://github.com/JuliusNickson/D-D-Visual-Tool/blob/a7568367f8782d438b02c512f0252b572e5eb735/docs/M1_BACKEND.md). The checked-out contract takes precedence if it has evolved.

## 2. Implement in small, testable steps

| Step | Where to work | Acceptance |
| --- | --- | --- |
| 1. Separate scene data | `src/engine/Battlefield.tsx`, `TokenView.tsx`, `mockBattlefield.ts` | Scene and roster consume the same input. An explicit preview still shows Warden and the raised Sentry. No live data is mixed with preview props. |
| 2. Connect and validate | `src/services/` and a revisioned room store | Keep `/api/v1/ws` for the version handshake. Use `/api/v1/rooms/demo/ws` for the game. Validate version, room, message shape and values before updating state. Close sockets and timers on unmount. |
| 3. Render a snapshot | Existing instancing, coordinates and picking modules | Use the snapshot's dimensions, floor, blocked cells and token IDs. Resolve approved assets through `starterAssets.ts`. A full snapshot replaces the store, including after restart. |
| 4. Request a move | Selection, roster and room service | Allow a controllable token to send a destination with its ID, a fresh request UUID and current revision. Offer a keyboard option. Limit input to one pending request. Indicate pending and rejected states in text. |
| 5. Reconcile and animate | Store, token view and selection highlight | Apply the next confirmed revision once. Interpolate the model, label and highlight together. Respect reduced motion. On-demand rendering needs invalidation during animation. Keep canonical positions in the store. |
| 6. Recover | Socket service and store | Ignore duplicate revisions and events from old sockets. On gaps or stale rejections, pause input and request resync. Reconnect with a fresh snapshot. Clear obsolete pending input. Never silently switch a disconnected game to preview mode. |

Start with the first row. Preserve pan, zoom, quarter turns, pitch toggle, reset, upper-surface selection, roster focus and phone layouts. The local map has two elevations. The live demo has one. A logical (x, y, z) cell center renders at (x + 0.5, z, y + 0.5). One square is 5 feet.

## 3. Prove the result

Run the [local setup](../README.md#run-locally) with the room backend and no DATABASE_URL. Start with a fresh process for the initial coordinates. Run these from the repository root after installing web dependencies and Playwright Chromium.

```sh
cargo test --locked -p server --test m1_room
npm --prefix apps/web run lint
npm --prefix apps/web run typecheck
npm --prefix apps/web run test
npm --prefix apps/web run build
VTT_EXPECT_API=1 npm --prefix apps/web run test:e2e
```

The API flag enables the existing handshake test. Add a separate Playwright scenario using two independent browser contexts and real room traffic. Keep offline preview tests deterministic. Configure the live run to fail if the room is missing.

- [x] Both browsers show the Scout at (9, 9, 0) and Sentry at (8, 9, 0) with four blocked cells. Verify visible positions, not just socket messages.
- [x] Request (9, 8, 0) from spawn. Show a blocked reason without movement. Sentry cannot be controlled.
- [x] A clicks (10, 9, 0). Both browsers show the Scout there after exactly one revision. Rotate one view and verify cell selection still works.
- [x] Disconnect B. Move A to (10, 10, 0), reconnect B and verify both show the latest position. Verify stale requests and out-of-bounds input leave state unchanged.
- [x] Unit-test invalid frames, duplicate events, lost revisions, stale rejections and a new snapshot with a lower revision after restart.
- [x] Record the checks, any skipped cases and remaining gaps in [project status](PROJECT_STATUS.md). Only mark M1 complete after the rendered two-browser scenario passes.
