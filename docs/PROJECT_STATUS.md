# Project status — foundation

M0 implementation scaffold (not a finished VTT). See DEVELOPMENT_PLAN.md for the planned acceptance gate.

## Implemented
- Cargo workspace: grid-engine, combat-core, protocol, persistence, server.
- Logical coordinates/bounds and entity identifiers; no pathfinding or combat yet.
- Axum HTTP health route and read-only WebSocket version handshake.
- PostgreSQL compose service, migration, optional DB connection.
- React/TypeScript + React Three Fiber orthographic 20x20 local scene, pan/zoom/orbit and camera reset/top-down view.
- Web API/WS status hooks; strict TypeScript, Tailwind, Vite, Vitest and Playwright.
- CI workflow, existing documentation and graybox assets.

## Pending / next
- Repository: https://github.com/JuliusNickson/D-D-Visual-Tool (public). Confirm branch conventions, collaboration and licensing. Public repo does not itself grant a software license.
- Choose edition/rules profile, auth plan, and confirm initial diagonal/height conventions (DECISIONS.md).
- Approve/develop shared generated protocol types before expanding the contract.
- M1: map fixture served by Rust, room actor, confirmed movement and two-client synchronization.
- Do not expose the read-only dev scaffold as a production service. Production auth, invitation, persistence/security controls and hidden-state projection are future milestones.

## Verification
Local verification:
- Rust format, Clippy and workspace tests: passed (four unit tests; the isolated PostgreSQL migration smoke test requires a running DB).
- Frontend lint, TypeScript, Vitest (three tests), and production build: passed.
- Playwright (two tests): passed against a running Rust API using a temporary headless Chromium executable; verified scene navigation/canvas/camera controls and live HTTP/WebSocket handshake.
- PostgreSQL migration smoke test is configured in CI; local Docker/PostgreSQL runtime unavailable. No claim of local DB integration success.
- Build warns about the size of the lazy-loaded Three.js chunk; optimize during performance milestone.
- GitHub Actions results must be checked after publishing.
