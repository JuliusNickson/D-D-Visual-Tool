# Project status

**M1 is in progress. The next task is to connect the battlefield to the Rust room.** Start with the [Cursor handoff](CURSOR_HANDOFF.md). The [development plan](DEVELOPMENT_PLAN.md) defines the full milestone gates.

## What you can run

| Area | State | How to verify |
| --- | --- | --- |
| Foundation | On main | Start Rust and Vite. The sidebar reports HTTP health, the version handshake and database status. |
| 3D preview | [PR #2](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/2) merged | Open the battlefield, select Warden, switch to top-down, then pick Sentry on the raised platform. |
| Rust demo room | Implemented in [PR #1](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/1) | Check whether your checkout contains `shared/protocol.ts` and `crates/server/src/room.rs` before testing live play. |
| Shared browser movement | Pending | Render the same server-confirmed Scout move in two independent browsers and recover after reconnect. |

The local preview contains a 20×20 floor, an elevated platform, stairs, walls, a door, a crate and two selectable tokens. It uses instanced starter models. Camera changes preserve selection. Terrain is decorative. The sidebar's connection indicator covers the connectivity test only.

The server demo uses a different, flat map with the Scout, Sentry and four blocked cells. It runs on loopback and resets on restart. Never expose it as a public session. Authentication, DM/player filtering and durable room saves are later milestones.

## Verification at the preview merge

- PR #2 passed GitHub's Rust and web checks, including the PostgreSQL migration smoke test.
- Local frontend checks passed lint, strict TypeScript, 28 unit tests, production build and four Playwright tests with the API running. These cover the camera, selection, elevation, narrow screens and connectivity.
- Production preview was checked at 1280×800 and 375×780. All eight bundled models matched the starter files. The lazy-loaded Three.js bundle still triggers a size warning.
- The room has separate socket tests. A two-browser test of visible movement is still required.

## Open decisions

Keep M1 edition-neutral with one cardinal step per request and 5 feet per cell. Confirm the final rules profile, diagonal costs, identity model and release licensing before their respective milestones. See [decisions](DECISIONS.md). Team confirmation of local setup is separate from CI.
