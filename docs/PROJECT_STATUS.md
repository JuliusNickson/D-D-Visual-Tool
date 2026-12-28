# Project status

## M0 foundation

The Rust workspace, Axum health and version handshake, PostgreSQL migration, React/Three.js workshop, camera controls and CI are in place. GitHub Actions passed on main at `198633d`, including the PostgreSQL smoke test.

Team verification remains open. Both developers should confirm local startup and review the [decisions](DECISIONS.md) on game rules and asset provenance. Keep original placeholder assets with recorded sources. The final rules profile and public release license are undecided.

## M1 vertical slice

- Backend implemented on the feature branch. Rust serves one public demo map, validates cardinal movement and synchronizes tokens across local clients. [Cursor handoff and protocol](M1_BACKEND.md).
- Frontend integration pending. The workshop still renders a local grid. Cursor owns picking, selection, sending intents, animation of confirmed moves, error feedback and the two-browser rendering test in `apps/web`.
- Acceptance remains open until both browsers render the same server map and token moves, handle invalid requests and converge after reconnect. The room resets on server restart. Do not deploy it publicly.

## Checks for this backend change

- Rust format, Clippy, workspace tests and standalone type checking of the generated TypeScript passed locally. The isolated PostgreSQL test is run separately in CI.
- Frontend lint, type checking, Vitest, production build and two Playwright checks passed with a running API. The build still warns about the Three.js chunk size.
- A separate browser check used two Chromium contexts through Vite to verify the map, snapshots, confirmed move and reconnect at the WebSocket level. Rendered token interaction is still pending.
