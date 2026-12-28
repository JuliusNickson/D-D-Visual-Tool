# Project status

## M0 foundation

The Rust workspace, Axum health and version handshake, PostgreSQL migration, React/Three.js workshop, camera controls and CI are in place. The migration creates the `map_templates` table. Template editing and saving are planned for M2.

Team verification remains open. Both developers should confirm local startup and review the [decisions](DECISIONS.md) on game rules and asset provenance. Keep original placeholder assets with recorded sources. The final rules profile and public release license are undecided.

## M1 vertical slice

**Complete on main at `7ebbf94`.** The workshop’s [milestone panel](../apps/web/src/app/App.tsx) still displays M0. Use the **Live room** navigation link for shared movement.

- Backend is complete. Rust serves one public demo map, validates cardinal movement and synchronizes tokens across local clients. [Room protocol](M1_BACKEND.md).
- Frontend live movement is complete. The offline preview stays at `/battlefield`. The live room at `/battlefield/live` renders the server snapshot, sends one pending move, animates confirmed positions, and recovers from gaps or reconnect. Disconnect does not fall back to the preview.
- The [acceptance record](CURSOR_HANDOFF.md) describes the two-context Scout move, rejected input and rejoin. The room resets on server restart, even with PostgreSQL connected. Keep both servers on loopback.

## Verification at `7ebbf94`

[GitHub Actions](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/52337148246) passed on main, including the isolated PostgreSQL migration test. The web job runs the default Playwright suite. It does not start the Rust API or enable the two live checks.

| Local check | Result |
| --- | --- |
| `cargo test --locked --workspace` | 12 passed, including 4 room integration tests. The separate PostgreSQL smoke test was ignored locally. |
| Web lint, type checking, Vitest and production build | Passed, 36 unit tests. Vite warned about the size of the battlefield chunk. |
| Default Playwright | 3 preview tests passed. Handshake and live room skipped. |
| [Live Playwright](../README.md#live-browser-checks) | 5 passed, none skipped, with a fresh in-memory API. The rerun used separate loopback ports. Vite logged WebSocket `ECONNABORTED` errors during browser testing. |

## Next task

Review the [M2 map editor specification](M2_MAP_EDITOR.md), starting with board bounds, elevation connections and object placement (D1–D3). The first implementation phase is a validated template fixture shared by Rust and the renderer. Preserve both M1 routes and follow the [development plan](DEVELOPMENT_PLAN.md).
