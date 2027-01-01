# Agent instructions — tactical tabletop

## Mission and scope
Build a combat-first VTT, not an entire campaign platform: isometric-style 3D battlefield, map editor, grid movement/elevation, reusable combat profiles, initiative, damage, conditions, targeting, interactive terrain, and permission-filtered DM/player sessions. Aurora and Obsidian remain outside the core.

## Current task
Read [project status](docs/PROJECT_STATUS.md) and inspect the checkout before planning work. Use the next task in that status file and the [development plan](docs/DEVELOPMENT_PLAN.md). Check open PRs before starting. Consult the [M2 specification](docs/M2_MAP_EDITOR.md), [M3 profiles](docs/M3_PROFILES.md), [M4 movement](docs/M4_MOVEMENT.md), [M5 combat](docs/M5_COMBAT.md), [M6 targeting](docs/M6_TARGETING.md), [M7 terrain](docs/M7_TERRAIN.md), [M8 multiplayer](docs/M8_MULTIPLAYER.md) and [Cursor handoff](docs/CURSOR_HANDOFF.md) for the active code paths. Preserve the offline preview, live room, saved maps, saved fights, local drafts and independent combatant HP.

## Read before changing
- `docs/ARCHITECTURE.md`: canonical technical boundaries.
- `docs/GAME_RULES.md`: canonical gameplay defaults; DM override policy.
- `docs/DEVELOPMENT_PLAN.md`: current milestone and acceptance criteria.
- `docs/DECISIONS.md`: unresolved choices and ADR log.
- For asset tasks: `docs/ART_DIRECTION.md`, `docs/ASSET_STANDARDS.md`, `docs/BLENDER_PIPELINE.md`.

## Non-negotiable architecture
- Rust server is authoritative for encounter transitions, ownership, permissions, RNG and hidden state.
- Core/grid crates are deterministic, independent of HTTP, persistence, rendering and system clock. Pass time/randomness explicitly when needed.
- Three.js consumes public client state; animation interpolates confirmed positions and must not change canonical rules.
- Do not send hidden entities, trap definitions, secret statistics or private logs to unauthorized clients. Filter snapshots, deltas, errors and asset requests on the server.
- Units: 1 logical horizontal cell = 5 feet; height integer ticks = 5 feet for MVP; mapping and pivots in ASSET_STANDARDS. Never use screen or mesh coordinates for rule validation.
- A template is reusable; a combatant instance owns live mutable state. Encounter terrain is a copy/snapshot, not the saved template.
- Use shared versioned Rust protocol/schema; regenerate types rather than hand-edit generated outputs.
- Prefer explicit finite state transitions and typed errors. Validate all external inputs. No arbitrary executable terrain scripts.

## Work process
1. Inspect the existing repository and active milestone. Do not assume planned paths already exist.
2. State the intended change, boundaries and tests; ask before changing public contracts, dependencies, data models, or security assumptions in materially incompatible ways.
3. Implement one vertical slice at a time; use placeholders for art; avoid speculative abstractions.
4. Preserve unrelated changes. Do not edit generated files directly or commit secrets, assets without provenance, or private campaign data.
5. Test normal, negative and boundary cases. For a protocol change test both ends and update docs. Do not claim a test ran if it did not.
6. Summarize actual modified files, checks, unresolved issues and a next task. Use a focused commit; do not push or merge unless asked.

## Conventions
- Rust: cargo fmt; clippy; typed Result; no panic/unwrap on untrusted input; newtype IDs; pure functions for rules; unit tests alongside code. Keep dependencies minimal.
- TS: strict mode; no unsafe casts to bypass contracts; feature-based modules; component composition; UI local state in React/Zustand and remote data in TanStack Query. Live room state is one revisioned Zustand store.
- Use accessible names, keyboard controls, focus, reduced-motion options; don't communicate status solely with color.
- Validate at API boundary and authorization before domain mutation. Use parameterized queries, bounded input sizes, sanitized logs.
- Asset generation: never clear an existing .blend session. Only run the starter script via headless factory startup into a new directory; preserve sources. Review every generated model in Blender or the VTT.

## Verification commands
- `cargo fmt --all -- --check`
- `cargo clippy --workspace --all-targets -- -D warnings`
- `cargo test --workspace`
- `npm --prefix apps/web run lint`
- `npm --prefix apps/web run typecheck`
- `npm --prefix apps/web run test`
- `npm --prefix apps/web run build`
- `npm --prefix apps/web run test:e2e`
For the [live browser checks](README.md#live-browser-checks), run `VTT_EXPECT_API=1 npm --prefix apps/web run test:e2e` against a fresh local API with `DATABASE_URL` unset. This enables both the version handshake and two-context movement test. The latter changes room state. Restart the API before repeating it. Record which browser tests ran and which were skipped.

## Two-agent collaboration
- Cursor owns `apps/web`, including the renderer, UI, room client and browser tests. Follow the scoped rules in `.cursor/rules/`.
- Codex owns Rust crates, migrations, shared protocol exports, Blender scripts and integration reviews. Review changes to shared contracts and migrations together.
- Use separate worktrees or branches. Keep generated files reproducible. When a task changes the milestone, update `docs/PROJECT_STATUS.md` and the next task in the same change. Distinguish work on main from open PRs.
