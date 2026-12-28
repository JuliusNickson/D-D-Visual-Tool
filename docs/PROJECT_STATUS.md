# Project status

## M0 foundation

The Rust workspace, Axum health and version handshake, PostgreSQL migration, React/Three.js workshop, camera controls and CI are in place. The migration creates the `map_templates` table. Template editing and saving are planned for M2.

Team verification remains open. Both developers should confirm local startup and review the [decisions](DECISIONS.md) on game rules and asset provenance. Keep original placeholder assets with recorded sources. The final rules profile and public release license are undecided.

## M1 vertical slice

**Complete on main at `7ebbf94`.** Use the **Live room** navigation link for shared movement.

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

## M2.1 — read-only map template

The [M2.1 implementation](M2_MAP_EDITOR.md#template-format-v1) in [PR #7](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/7) adds a versioned Rust document, bounded JSON validation, generated TypeScript and the shared Lantern Tavern example. At `/maps`, inspect 119 ground cells, a 5-foot landing between two stair flights and 12 balcony cells at 10 feet. The ground and balcony overlap at (8, 3). This view reads the exported fixture without an editor API or PostgreSQL.

Local verification on `feature/m2-1-map-templates` based on `c889122`

- Rust formatting, Clippy and 20 workspace tests passed. The separate migration test passed against disposable PostgreSQL 16. No migration changed.
- Web lint, type checking, 41 unit tests and the production build passed. The battlefield bundle still triggers Vite’s size warning.
- Default Playwright passed four tests including the stacked-floor check. It skipped the handshake and live movement. A fresh API on separate loopback ports passed all six with `VTT_EXPECT_API=1`.
- Inspected the raised balcony in isometric, rotated and top-down views. Tables, supports and railings use placeholder geometry.

## Next task

M2.2 adds a local DM library and PostgreSQL template operations. Review editor session access, the revision migration and the proposed HTTP contract before enabling writes. Keep both M1 routes and the read-only example available.
