# Project status

## M0 foundation

The Rust workspace, Axum health and version handshake, PostgreSQL migration, React/Three.js workshop, camera controls and CI are in place. GitHub Actions passed on main at `198633d`, including the PostgreSQL smoke test.

Team verification remains open. Both developers should confirm local startup and review the [decisions](DECISIONS.md) on game rules and asset provenance. Keep original placeholder assets with recorded sources. The final rules profile and public release license are undecided.

## M1 vertical slice

- Backend is complete. Rust serves one public demo map, validates cardinal movement and synchronizes tokens across local clients. [Room protocol](M1_BACKEND.md).
- Frontend live movement is complete. The offline preview stays at `/battlefield`. The live room at `/battlefield/live` renders the server snapshot, sends one pending move, animates confirmed positions, and recovers from gaps or reconnect. Disconnect does not fall back to the preview.
- The rendered two-browser scenario passed locally: both browsers showed Scout at (9, 9, 0) and Sentry at (8, 9, 0) with four blocked cells; a blocked step and a Sentry move left both tokens in place; A moved Scout to (10, 9, 0) and both browsers showed that cell; after B disconnected, A moved to (10, 10, 0) and a new B restored that position. The room resets on server restart. Do not deploy it publicly.

## Checks for this frontend change

- `cargo test --locked -p server --test m1_room`: 4 passed.
- `npm --prefix apps/web run lint`, `typecheck`, `test` (36 unit tests) and `build` passed. The build still warns about the Three.js chunk size.
- Offline Playwright: 3 preview checks passed; the handshake and live-room tests skipped without `VTT_EXPECT_API=1`.
- Live Playwright with `VTT_EXPECT_API=1` against a fresh API and `DATABASE_URL` unset: 5 passed, including the handshake and the two-browser rendered room test.
- A separate browser pass confirmed the preview still shows Warden and the raised Sentry, and that two live tabs converged after a confirmed Scout move.

## Next task

Start M2 map editor work from [the development plan](DEVELOPMENT_PLAN.md). Keep the M1 preview and live room working while the editor is added.
