# Project status

**Current checkpoint** · [M5 initiative and combat](DEVELOPMENT_PLAN.md#m5--initiative--combat-weeks-910) complete · [M6 targeting and effects](DEVELOPMENT_PLAN.md#m6--targeting--effects-week-11) complete · [M7 interactive terrain](DEVELOPMENT_PLAN.md#m7--interactive-terrain-week-12) complete · [M8 local acceptance](M8_MULTIPLAYER.md#five-player-acceptance) passed · [M9 playtest](M9_PLAYTEST.md) in progress · [Next task](#next-task) · [Cursor handoff](CURSOR_HANDOFF.md) · [Run locally](../README.md#local-dm-library)

M5.1 initiative and turns are [available in Rust](../README.md#test-initiative-and-turns). In the browser, use Skirmish for movement practice with saved maps and profiles, Profiles for independent HP checks, and the live demo room for shared movement. Use the [Combat screen](M5_COMBAT.md#run-a-fight) to save fights and run turns. Use the [health controls](M5_COMBAT.md#hit-points) for typed or final damage, healing, temporary HP and decisions at zero HP. Roll [dice](M5_COMBAT.md#dice-and-dm-edits), correct HP and review the [combat log](M5_COMBAT.md#combat-log) on the same screen. Use [Ruler & areas](M6_TARGETING.md#m63-ruler-and-areas) to measure a creature or preview an area before choosing recipients. Use [Doors](M7_TERRAIN.md#m72-door-controls) and [Terrain & destruction](M7_TERRAIN.md#m74-destruction-controls) to change the battlefield during a fight.

## M0 foundation

The Rust workspace, Axum health and version handshake, PostgreSQL migration, React/Three.js workshop, camera controls and CI are in place. The migration creates the `map_templates` table. Migration 0002 adds revision checks for the M2.2 library.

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

**Merged on main at `b22d13a`.** The [M2.1 implementation](M2_MAP_EDITOR.md#template-format-v1) in [PR #7](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/7) adds a versioned Rust document, bounded JSON validation, generated TypeScript and the shared Lantern Tavern example. At `/maps`, inspect 119 ground cells, a 5-foot landing between two stair flights and 12 balcony cells at 10 feet. The ground and balcony overlap at (8, 3). This view reads the exported fixture without an editor API or PostgreSQL.

Local verification on `feature/m2-1-map-templates` based on `c889122`

- Rust formatting, Clippy and 20 workspace tests passed. The separate migration test passed against disposable PostgreSQL 16. No migration changed.
- Web lint, type checking, 41 unit tests and the production build passed. The battlefield bundle still triggers Vite’s size warning.
- Default Playwright passed four tests including the stacked-floor check. It skipped the handshake and live movement. A fresh API on separate loopback ports passed all six with `VTT_EXPECT_API=1`.
- Inspected the raised balcony in isometric, rotated and top-down views. Tables, supports and railings use placeholder geometry.

## M2.2 — local DM library

**Merged on main at `07105ee` via [PR #8](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/8).** [Local setup](../README.md#local-dm-library) and [HTTP contract](M2_MAP_EDITOR.md#saving-loading-and-portability). The opt-in library creates stone boards and tavern copies, lists summaries, opens saved previews, and supports rename, duplicate, reload, Save As and confirmed deletion. M2.2 provided a read-only geometry preview. With `VTT_LOCAL_EDITOR=1`, Maps automatically starts a DM session for the trusted local preview. Both demo sockets remain separate.

- Rust formatting, Clippy and 22 default tests passed. Both opt-in PostgreSQL tests passed separately on PostgreSQL 16. Coverage includes fresh install, v1 upgrade, access denial, pagination, invalid and unsupported documents, simultaneous edits, stale deletion and storage failure.
- Web lint, type checking, 43 unit tests and production build passed. Vite still warns about the large battlefield chunk.
- Default Playwright passed six tests and skipped the two live checks and the PostgreSQL workflow. A fresh API without a database passed eight, including handshake and two-context movement, skipping only the PostgreSQL workflow. The dedicated PostgreSQL run passed all three library tests, including conflict recovery across tabs. Vite logged WebSocket `ECONNABORTED` during browser teardown.
- Inspected the saved tavern at 1160×800 and the library at 375×810. CI runs the default browser checks and both Rust database tests.

## M2.3 — floor editor and automatic draft recovery

**Merged on main at `bd5be2e` via [PR #9](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/9).** [Editing instructions](../README.md#edit-a-floor) and [recovery contract](M2_MAP_EDITOR.md#automatic-draft-recovery). Start an empty board or stone rectangle, copy the tavern or open a saved map. Edit the ground with mouse or keyboard, confirm fills and support removal, undo or redo up to 100 actions, preview the complete map and download JSON. The existing API and migration are unchanged.

Drafts stay in IndexedDB for the current browser profile and origin. Restore starts a dirty editing session. Only an explicit save updates the server. A changed or missing base leaves the draft available for Save As. If local storage fails, save manually or download the document before leaving.

- Rust formatting, Clippy, 22 workspace tests and both opt-in PostgreSQL 16 tests passed.
- Web lint, type checking, 49 unit tests and production build passed. Vite still warns about the size of the battlefield bundle.
- Default Playwright passed 10 tests and skipped two live and three PostgreSQL workflows. With a fresh in-memory API, 12 passed and only the three database workflows were skipped. The PostgreSQL run passed all 10 library, floor and tavern tests, including restore without writes, stale copies, failed storage and keyboard editing.
- Checked an 8×5 board on desktop and picked the far corner of 40×30 and 40×40 boards at 375×780.

## M2.4 — layered floors and pieces

**Merged on main at `b2bb0bc` via [PR #10](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/10).** The [editor](../README.md#edit-a-floor) picks on the active plane from −4 to 8. Wall and door slots, two-level runs, table footprints and starts get placement feedback before Rust revalidates the document. Undo covers replacement, rotation, movement and confirmed support removal. No changes to storage or the wire format.

- Web lint, type checking, 58 unit tests and production build passed with the existing bundle-size warning. Inspected the desktop and 375-pixel layouts.
- All 14 browser checks for the local library, floors, geometry and tavern passed against PostgreSQL 16. The first live run passed 14 tests and timed out rejoining the demo. All five workshop and live tests passed twice on fresh APIs.
- Rust formatting, Clippy and 22 workspace tests passed. Ran both opt-in PostgreSQL integration tests separately.

## M2.5 — portable maps and recovery under concurrent edits

**Merged on main at `40bd5c3` via [PR #11](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/11).** [Import JSON](../README.md#exchange-a-map) validates a bounded local file, previews counts and opens a new unsaved copy. Download validates and sorts a copy of the current map. Saved server documents go through the same runtime checks. No dependency, schema or migration changes.

- Web lint, type checking, 63 unit tests and production build passed. The battlefield chunk still exceeds Vite’s warning threshold.
- All 16 local library, geometry, floor, file exchange and tavern browser checks passed with PostgreSQL 16. The imported copy received a different template ID on explicit save. A delayed update left a newer restored draft available in a second tab.

## M2.6 — isolated test encounters

**Merged via [PR #12](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/12) at `70892cc`.** The [M2 acceptance scenario](M2_MAP_EDITOR.md#acceptance-scenario--lantern-tavern) now has automated coverage. The [comparison walkthrough](../README.md#compare-a-test-encounter) uses a single local DM session. Capturing a saved revision creates a server-owned copy independent of later changes or deletion. A stale request preserves the existing copy. Restarting the server or creating another test clears the previous one. No migration, demo socket change or new dependency is required.

- Rebuilt the 12×10 tavern from a plain stone rectangle in the editor. The reloaded layout matched all 132 surfaces, 48 edges, 2 stair flights, 3 props and 2 starts in the reference.
- Recovered a moved crate after closing the editing tab and verified the server still had revision 1. Explicit Save created revision 2. A stale capture from another tab failed. Revision 3 moved a wall from (0,0,0) to (1,1,0) and opened the south door. The encounter still showed revision 2 and the original closed door. Verified it remained readable after source deletion.
- Rust formatting, Clippy, 24 workspace tests and 3 opt-in PostgreSQL integration tests passed. Regenerated the shared contract and ran its drift checks.
- Web lint, type checking, 65 unit tests and the production build passed. Vite still reports the large battlefield chunk.
- The fresh API run passed 16 browser tests, including two-client movement, rejection and rejoin. It skipped 7 PostgreSQL cases. The disposable library run passed all 18 Maps tests, including those 7. The [Playwright scenario](../apps/web/tests/encounter.spec.ts) attaches the comparison screenshot to its results.

## M3.1 — profiles and portable files

**Merged at `f404bee` via [PR #13](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/13).** The [profile guide](M3_PROFILES.md) covers the Rust contract, generated examples and offline viewer at `/profiles`. The original scout and hound use local emblems. Files exclude mutable HP, credentials and ownership. Rust and TypeScript reject unknown fields and unsafe references.

- Formatting, Clippy, 26 Rust tests and three opt-in PostgreSQL tests passed.
- Web lint, type checking, 68 unit tests and the production build passed. The battlefield chunk warning remains. The browser test covers keyboard selection, failed imports, a round trip and 375-pixel width.

## M3.2 — local profile library

**Merged at `14ad419` via [PR #14](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/14).** The [editor and library](M3_PROFILES.md#edit-and-save) support new profiles, editable copies, saves, reloads, duplication and confirmed deletion. Apply migration 0003 by starting the API with the [local database](../README.md#local-dm-library). Local edits remain in memory. Export a file before leaving if the API is unavailable.

- Rust formatting, Clippy, 27 workspace tests and four opt-in PostgreSQL tests passed. Coverage includes unauthorized requests, malformed data, two concurrent updates, stale deletion and independent copies.
- Web lint, type checking, 68 unit tests and production build passed with the existing battlefield size warning. Browser checks covered the three existing Maps library flows and two profile flows. A stale edit with 47 HP remained available for Save as copy after a competing save set the original to 50 HP.

## M3.3 — independent combatants

**Merged via [PR #15](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/15).** The [practice walkthrough](M3_PROFILES.md#practice) completes the M3 acceptance check. The API owns one temporary pair, separate from the map test encounter and the live demo. It accepts a final damage amount, with no automatic combat rules. The profile stays reusable.

- Saved the example hound with 24 maximum HP. After 7 damage A had 17 HP and B retained 24. Reloading the profile preserved its original maximum. Changing the source to 31 left both practice instances intact. Restarting practice created a new pair with 31 HP each.
- Rust formatting, Clippy, 29 workspace tests and five PostgreSQL integration tests passed. Concurrent damage carrying the same revision succeeded only once. An invalid target, stale source or unauthorized request left the active pair unchanged.
- Web lint, type checking, 69 unit tests and production build passed with the existing battlefield size warning. Browser checks included a 375-pixel view and damage beyond remaining HP.
- The fresh API browser run passed 17 tests including shared movement and rejoin. It skipped nine PostgreSQL scenarios. The separate database run passed 21 Maps and Profiles tests including those nine. See the [reproduction steps](../README.md#live-browser-checks).

## M4.1 — terrain and picking

**Web changes merged at `5130818` via [PR #16](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/16).** Cursor fixed stale hover after camera turns and wheel zoom. [Browser tests](../apps/web/tests/stacked-picking.spec.ts) cover picking and outlines at (8, 3) on the ground and balcony in both camera modes through four quarter turns. With all floors shown, the balcony covers the ground. HTML name labels can overlap outlines.

**Rust changes merged at `15f30de` via [PR #17](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/17).** The [walking graph](M4_MOVEMENT.md) uses validated support, prop footprints, blocking edges and explicit two-way slopes. Tests cover 1–4 cell widths, corner clipping, voids, independent stacked levels, extreme coordinates and both Lantern Tavern flights. The accepted costs are 5 ft for a horizontal step including a diagonal and 5 ft per square traveled on a flight.

- Local verification passed formatting, Clippy, 35 Rust tests and five additional PostgreSQL checks. Web lint, type checking, 69 unit tests and production build passed with the existing size warning.
- The fresh API run passed 22 browser checks and skipped nine database workflows. The disposable PostgreSQL run passed all 26 Maps, Profiles and picking checks including those nine.

## M4.2 — walking routes and budget

**Rust and generated contract merged at `b779f6d` via [PR #18](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/18). Web overlay merged at `2917d9b` via [PR #19](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/19).** The [local DM exercise](M4_MOVEMENT.md#m42-walking-exercise) starts one 30 ft walker at the foot of the stairs. The server calculates weighted paths, reachable destinations and remaining movement. At (8, 3), the balcony costs 25 ft and the ground costs 30 ft. Stale, duplicate and invalid moves cannot spend movement. Replacing a walk leaves saved data and the shared room alone.

- Formatting, Clippy, 44 Rust tests, five PostgreSQL integration tests, web lint, type checking, 69 unit tests and the production build passed. The existing battlefield bundle warning remains.
- A [browser contract test](../apps/web/tests/walking-contract.spec.ts) used the real editor transport with the Rust API and no database. The fresh demo API run passed 22 checks and skipped the ten editor-only cases.

**Web overlay.** [Walk practice](../apps/web/src/features/walks) at `/battlefield/walk` shows reachable tiles, the measured route with cumulative feet, remaining movement and rejections. It works by mouse, touch or keyboard and needs an explicit confirmation. The client displays only costs returned by Rust and rejects responses that disagree with the confirmed view. No Rust, contract or dependency changes.

- With the real API, the ruler gave 30 ft on Ground and 25 ft on Balcony at (8, 3) in both camera modes through four quarter turns without spending movement. A confirmed climb left 5 ft and a step to (9, 3, 2) left zero. A second tab recovered from its stale position.
- Scripted browser tests cover keyboard-only use, cancellation, blocked tiles, 422, 412, 404, late previews, repeated input, lost replies, a disabled editor and a 375-pixel screen.
- Fixed map labels that could stay in the canvas corner on a still screen, because creating a label did not request a frame.
- Web lint, type checking, 83 unit tests and production build passed with the existing battlefield size warning. Rust formatting and 44 workspace tests passed. Clippy was not rerun.
- Default Playwright passed 31 and skipped 15. The fresh demo API run passed 33 and skipped 13, including shared movement. The editor API run passed 35 and skipped 11. Before the merge, the five PostgreSQL integration tests passed and the 30 database browser tests, including the nine workflows, passed on a disposable PostgreSQL 16. An earlier run of the same tests timed out once in draft recovery under load. That test then passed 15 repeats on this branch and on main.
- The first CI run on main failed one phone test, which measured the cost label before it was drawn. [PR #20](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/20) fixed it.

## M4.3 — confirmed movement

**Web animation merged at `14a45a0` via [PR #20](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/20). The skirmish API and occupancy rules merged at `eb32c70` via [PR #21](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/21). The skirmish setup screen merged at `1200c9d` via [PR #22](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/22). Movement on that screen merged at `1e06a3c` via [PR #23](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/23). DM overrides merged at `ddcf0f0` via [PR #24](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/24). The skirmish screen now includes all four movement modes.**

- [Walk practice](../apps/web/src/features/walks) moves the walker through each waypoint of the path returned by an accepted move, including both stair flights. A second accepted move continues from the first, even when it is confirmed mid-walk. The route is stored with the position it confirmed, so a pending or rejected move cannot cut a walk short. A rejected move adds no animation. Stale and lost replies place the walker directly. Reduced motion does the same.
- A walk stays visible until it reaches its floor, and changing floors does not replay it. While walking, the token ignores the pointer because its cell is already the destination.
- This also fixes a label that could stay on the previous tile after a move without animation.
- Checks after merging main: lint, typecheck, build, 87 unit tests, Rust formatting, Clippy and 44 Rust tests passed. The live demo configuration passed 40 browser tests and skipped 14. The database configuration passed 31 with none skipped. The walking tests passed 23 against the real API. The five animation tests passed 16 repeats each under heavy load.
- The mid-walk test fails on the earlier code, where confirming a second move made the walker jump to the end of the first.
- [Occupancy](M4_MOVEMENT.md#other-creatures) is in the grid engine and walk turns. A creature can pass an ally but not stop on anyone, and enemies block. No contract, database or web change. Formatting, Clippy and 52 Rust tests passed, and the 5 real API walking browser tests still pass. The five PostgreSQL tests were not run because no database code changed.
- The [skirmish API](M4_MOVEMENT.md#m43-skirmish) places 1–32 saved profiles on a saved map revision and moves them one at a time. Tests cover split movement, an ally and an enemy on the tavern stairs, a 2×2 creature, simultaneous and stale moves, bad placements and later edits to the sources. No migration or new dependency.
- Checks for the skirmish: formatting, Clippy and all 65 Rust tests passed, including 6 against disposable PostgreSQL 16. Web lint, typecheck, 87 unit tests and build passed. The database browser run passed 32. The live demo run passed 40 and skipped 15.
- The [skirmish screen](M4_MOVEMENT.md#skirmish-screen) chooses a saved map, places saved profiles and shows the running skirmish. Wide creatures are drawn and picked at full size. Walk practice now shares its tile aiming and behaves as before.
- Checks for the screen: web lint, typecheck, 108 unit tests and build passed. The database browser run passed 37. The live demo run passed 41 and skipped 19. No Rust or contract change, so Rust tests were not repeated.
- Creatures now move on the [skirmish screen](M4_MOVEMENT.md#skirmish-screen) with a range, ruler, confirmation and animation. Real API tests cover passing an ally on the stairs, an enemy blocking them, a 2×2 creature stepping onto its own space, split movement, a second tab, a lost reply and a replaced skirmish. Clicking a wide creature now reports the tile under the pointer.
- Routes no longer zigzag. Among equally cheap routes the [search](../crates/grid-engine/src/surface/routes.rs) now takes the shortest, then the straightest. Costs, reachable squares and the contract are unchanged. Walk practice uses the same search.
- Checks for movement and routes: formatting, Clippy and all 68 Rust tests passed, including 6 against disposable PostgreSQL 16. Web lint, typecheck, 121 unit tests and build passed. The database browser run passed 42. The live demo run passed 41 and skipped 24.
- A [DM override](M4_MOVEMENT.md#dm-overrides) places a creature on any free square where it fits, or sets its remaining movement. It is a separate command with a required reason, and the screen lists every entry. Tests cover a creature lifted past stairs it cannot use, refused and simultaneous overrides, a full log, a second tab and a lost reply.
- Checks for overrides: formatting, Clippy and all 72 Rust tests passed, including 6 against disposable PostgreSQL 16. Web lint, typecheck, 135 unit tests and build passed. The database browser run passed 44. The live demo run passed 41 and skipped 26. No migration or new dependency.
- The [special movement API](M4_MOVEMENT.md#special-movement) previews and confirms teleport, forced movement and flight. A push stops at the last clear square. Walking and flight have independent allowances. The roster checks both balances in server replies. The override log stays in memory until M5.
- Checks for special movement include Rust formatting, Clippy, 82 Rust tests including seven with PostgreSQL 16, web lint, typecheck, 137 unit tests and build. The [browser contract test](../apps/web/tests/skirmish.spec.ts) uses the real editor connection, then reopens the skirmish to verify the result. No migration or new dependency.
- The [movement controls](M4_MOVEMENT.md#skirmish-screen) show both balances, confirm actual push distance and handle teleport and flight. The browser checks the selected creature, revision, route and balances before updating. A stale or lost reply triggers a read without automatic replay.
- Web lint, typecheck, 140 unit tests, production build and both new real API browser scenarios passed. The scenarios cover keyboard flight, teleport range, partial and blocked pushes, cancellation on a phone and recovery after a lost reply.

## M5.1 — initiative and turns

**Merged on main at `b07ab88` via [PR #27](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/27).** The [Rust combat core](../crates/combat-core/src/skirmish/combat.rs) takes fresh terrain and 1–32 combatants with full movement balances and manual initiative scores. Highest score goes first. Supply the roster in the DM’s preferred order for ties.

Start opens round 1. Only the current creature can walk, fly, spend an action or bonus action, or end its turn. Anyone can spend a reaction, including before their first turn. Each turn starts with both movement allowances and all three resources restored for that creature alone. Passing the last creature advances the round. Pause preserves the turn and balances. End combat is final from either active or paused play.

Movement and turn commands share a revision. The [core tests](../crates/combat-core/src/skirmish/combat/tests.rs) exercise split movement, out-of-turn reactions, ties, solo rounds, stale commands and rejected transitions. M4 practice stays separate. No new screen, API, protocol or database changes.

Rust formatting, Clippy and 81 workspace tests passed, including six new combat tests. Seven isolated PostgreSQL tests were ignored. Web and browser checks were not run for this Rust-only change.

## M5.2a — combat persistence

**Merged at `91eb7ff` via [PR #28](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/28).** [Migration 0004](../migrations/0004_saved_combats.sql) and the [internal Rust service](../crates/server/src/combats.rs) save a draft and each accepted change with an audit event. Loading restores the copied terrain, profiles, initiative ties, turn, round, resources and independent movement balances. [Storage details](ARCHITECTURE.md#m52a-saved-combat).

Rust formatting, Clippy, 83 workspace tests and eight opt-in PostgreSQL 16 tests passed. The [recovery test](../crates/server/tests/library/combats.rs) deletes both sources, closes the connection pool, opens a new pool and resumes a paused fight into round two. It covers creation retries, competing commands, rejected actions, failed audit inserts and an invalid stored turn. No API routes, protocol or web changes. Browser tests were not run.

## M5.2b — combat API

**Merged at `3709ccd` via [PR #29](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/29).** The [local DM API](M5_COMBAT.md) creates and reopens saved fights by ID and accepts revision-checked commands. The [generated contract](../shared/protocol.ts) exposes turn order, resources and movement balances. Retries identify the original accepted revision and return the current view. No new migration, dependency or UI change.

- Formatting, Clippy, 84 Rust workspace tests and nine PostgreSQL 16 tests passed. [API tests](../crates/server/tests/library/combat_api.rs) cover authorization, input limits, private fields, competing commands, retries and recovery with a new session.
- Web lint, type checking, 140 unit tests and production build passed. The live demo browser run passed 41 and skipped 29 editor and database checks. All 47 selected database browser tests passed. A separate local Playwright check using the generated contract and editor transport restored the exact paused view across two API processes, then resumed into round two.
- Existing ts-rs attribute, Vite bundle size and WebSocket teardown warnings remain.

## M5.2c — combat UI

**Merged at `27af92b` via [PR #30](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/30).** The [Combat screen](M5_COMBAT.md#run-a-fight) shares setup and rendering with Skirmish. Enter initiative, arrange ties and save the draft before starting. Numbered tokens match the initiative ribbon. Actions, bonus actions, reactions, walking and flight use server-confirmed balances. Bookmark individual fights or reopen the last one from Combat. Skirmish remains independent.

- Web lint, type checking, 153 unit tests and the production build passed. The fresh in-memory API run passed 42 browser tests including shared movement and rejoin. It skipped 31 editor and database cases. The separate PostgreSQL 16 run passed all 50 selected tests, including the new [combat checks](../apps/web/tests/combat.spec.ts). Vite still warns about bundle size and logs WebSocket teardown errors.
- Verified a lost draft reply, keyboard setup, a tied round, an out-of-turn reaction, refresh, a stale tab, a lost command reply, reconnect and a 375-pixel screen. A separate two-process browser check paused round two, restarted the API, reopened the URL and resumed play. No Rust or contract changes.

## M5.3a — combatant HP

**Merged at `499b634` via [PR #31](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/31).** The [Rust combat core](../crates/combat-core/src/skirmish/combat.rs) tracks current and temporary HP by combatant ID. Older fights start at the captured profile maximum with no temporary HP. The [internal commands](M5_COMBAT.md#hit-points) use the existing revision and audit transaction. No migration, public API or screen changes.

Formatting, Clippy, 87 workspace tests and nine isolated PostgreSQL 16 tests passed. The recovery test uses two copies of one profile, deletes the sources, applies damage and temporary HP, then reopens the paused fight through a new pool. Web and browser tests were not run.

## M5.3 — local DM health controls

**Merged at `e5caccf` via [PR #32](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/32).** The [HP controls](M5_COMBAT.md#hit-points) bring the health portion of M5.3c and M5.3d forward. The generated contract exposes per-creature totals and revision-checked commands. Select any combatant to apply final damage, heal or replace temporary HP. At zero HP, **Down** prompts the DM and preserves the turn. The DM resolves modifiers and dice before entering damage.

Formatting, Clippy, 87 Rust workspace tests, nine PostgreSQL checks, lint, type checking, 156 web unit tests and the production build passed. The [API test](../crates/server/tests/library/combat_api.rs) covers duplicate damage and stale healing. The [phone scenario](../apps/web/tests/combat.spec.ts) checks independent HP, reload and recovery from zero.

## M5.3b — damage types and defeat

**Merged at `220aaeb` via [PR #33](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/33).** The [Rust core](M5_COMBAT.md#combatant-health-in-rust) groups damage by type, applies defenses and flags zero HP for DM review. Defeated tokens retain their space and initiative. Internal typed damage uses captured resistances. PR #33 covered Rust rules and persistence. The integration below adds profile, API and UI support.

Formatting, Clippy, 90 workspace tests and nine isolated PostgreSQL 16 tests passed. The recovery test applies resisted damage after source deletion and reconnection, then reloads a defeated combatant. Web and browser tests were not run.

## M5.3b — profile and combat integration

**Merged at `8a1e084` via [PR #34](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/34).** [Typed damage and outcomes](M5_COMBAT.md#typed-damage-and-outcomes) are available in saved combat. The profile editor supports all three defense lists. The API accepts mixed hits, keeps manual final damage separate and saves zero-HP decisions. Old profiles and saves load without a migration. The [API checks](../crates/server/tests/library/combat_api.rs) include source deletion, retry, immunity and stale decisions. The [phone test](../apps/web/tests/combat.spec.ts) covers grouped damage, reload and healing a defeated creature.

## M5.3c — dice, DM edits and saved combat

**Merged at `2da6422` via [PR #35](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/35).** The [local DM API](M5_COMBAT.md#dice-and-dm-edits) adds server rolls with optional typed damage and reasoned HP corrections. Identical retries return the original outcome with the latest view. Both existing damage paths and zero-HP decisions remain available. No migration or UI change.

Checks on main at `2da6422` passed: formatting, Clippy, 95 workspace tests, nine PostgreSQL 16 tests, web lint, type checking, 160 unit tests and the production build. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/52963261523) passed 40 browser tests and skipped 35. Those 35 passed locally against fresh APIs, with disposable PostgreSQL for the library tests. A fight saved by a pre-M5.3 server also reopened on main, played through two rounds over the API and survived a restart. A retried roll returned its original outcome.

## M5.3d — combat controls and log

**Merged at `5a207fa` via [PR #36](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/36). This completes M5.** The Combat screen adds [server dice, HP corrections](M5_COMBAT.md#dice-and-dm-edits) and a [combat log](M5_COMBAT.md#combat-log). A new DM-only history route returns accepted commands and their outcomes in pages of 50. A creature at zero HP gets **Skip turn**. No migration, dependency or rule change.

- Formatting, Clippy, 95 workspace tests, eight PostgreSQL 16 library tests, web lint, type checking, 181 unit tests and the production build passed. The [API test](../crates/server/tests/library/combat_api.rs) covers the log’s access guard, paging, private fields and earlier commands.
- The [two-round gate](../apps/web/tests/combat.spec.ts) passed in the browser by keyboard with an out-of-turn reaction, dice, healing, defeat, a skipped turn and a logged correction. Reopening showed the same log, and unauthorized requests changed nothing. A phone test covers a lost roll, a failed log read and paging.
- All selected database and live-room browser tests passed on isolated APIs. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/52969438273) passed on the pull request. It skips the database browser tests, including the two-round gate, so run them locally after combat changes.

## M6.1 — range and sight

**Merged at `a5b604f` via [PR #37](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/37).** The grid engine measures [combat distance, line of sight and suggested cover](M6_TARGETING.md#m61-range-and-sight). Tests cover large creatures, stacked floors, corners, doors, props and both directions, including the real tavern map. No API, migration, dependency or UI change.

Formatting, Clippy and 103 workspace tests passed locally. The nine PostgreSQL tests and the web checks were not run locally. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/52971033114) passed on the pull request.

## M6.2 — areas and targeting API

**Merged at `d38f98d` via [PR #38](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/38).** The [targeting API](M6_TARGETING.md#targeting-api) previews spheres, cones, lines, cubes and single targets in a saved fight. It returns affected cells, distances, suggested cover, suggested targets and a range check without changing the fight. A second read-only route lists each creature's captured abilities. No migration, dependency or UI change.

Formatting, Clippy, 113 workspace tests, ten PostgreSQL 16 tests, web lint, type checking, 181 unit tests and the production build passed locally. Browser tests were not run locally. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/52974300288) passed on the pull request.

## M6.3 — targeting UI

**Merged at `d151851` via [PR #39](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/39).** The [saved combat screen](M6_TARGETING.md#m63-ruler-and-areas) uses the M6.2 API for distance, suggested cover, ability range and area cells. The DM can rotate directional templates, inspect levels and override the suggested list before confirming damage one creature at a time. Previewing never writes to the encounter. No migration, wire change or new dependency.

Local verification covered Rust formatting, Clippy, 113 workspace tests, ten PostgreSQL 16 tests, web lint, type checking, 196 unit tests and the production build. The [targeting browser checks](../apps/web/tests/targeting.spec.ts) cover phone-width delayed and stale responses plus a real Lantern Tavern fight with stacked creatures, range checks, keyboard rotation, pointer picking and a confirmed HP change after reload. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/53009990971) passed on the pull request.

## M6.4 and M6.5 — conditions and durations

**Merged at `dadb74c` via [PR #40](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/40).** [Saved conditions](M6_TARGETING.md#m64-saved-conditions) have stable fight-scoped IDs and optional countdowns. Turn changes expire effects and clear links in the same revision. Grappled and stunned block walking and flight without refunding spent movement. The [DM controls](M6_TARGETING.md#m65-running-conditions) support reminders, duration edits, concentration and manual removal. No migration is needed.

The multi-level Lantern Tavern scenario passed at phone width. It checks area targeting, damage, a timed condition, ending concentration and reloading. A separate restart check used three server processes with the same PostgreSQL database to reopen a snapshot without conditions, replay a linked effect and verify expiry across a round wrap. Local checks passed for formatting, Clippy, 119 Rust workspace tests, 11 PostgreSQL tests, lint, type checking, 208 web unit tests and production build. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/53012420754) passed on the pull request.

## M7.1 — doors in a saved fight

**Merged at `23714b6` via [PR #41](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/41).** A creature can [open or close a bordering door](M7_TERRAIN.md#m71-doors-in-a-saved-fight) once per turn for free and keep walking. Another use costs its action. The DM can open, close or lock any door. Movement, sight and areas change in the same revision. Fights saved before M7 reopen unchanged. The web client validates and logs door changes, and has no door controls yet. No migration or new dependency.

Formatting, Clippy, 126 workspace tests, 12 PostgreSQL 16 tests, web lint, type checking, 223 unit tests and the production build passed locally. All 11 saved combat and targeting browser tests passed against a fresh API and database. They do not use doors. Other browser tests were not run. `Conditions.tsx` became `ConditionControls.tsx` because it clashed with `conditions.ts` and broke the Windows build. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/53025232737) passed on the pull request.

## M7.2 — door controls

**Merged at `8ba6b39` via [PR #42](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/42).** The [Doors panel](M7_TERRAIN.md#m72-door-controls) on the saved combat screen opens and closes doors for the current creature, shows whether that is free or costs the action, and keeps DM changes separate. Doors can be chosen on the map or by keyboard. Locked doors are labeled. Targeting previews refresh after a change. No Rust, contract, migration or dependency change.

Web lint, type checking, 229 unit tests and the production build passed locally. All 84 browser tests passed, 82 against a fresh API with PostgreSQL 16 and the two live-room checks against an API without a database. The three new [door tests](../apps/web/tests/doors.spec.ts) cover phone width, keyboard use, map picking, cover changes, reload and a stale tab. Rust tests were not rerun locally because no Rust code changed. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/53027474874) passed on the pull request. It skips the database browser tests, including the door tests, so run them locally after door changes.

## M7.3 — breakable objects and floors

**Merged at `aab248b` via [PR #43](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/43).** The DM can [give doors, walls and props HP, break them and collapse floors](M7_TERRAIN.md#m73-breakable-objects-and-floors) through the combat API. Movement and sight change in the same revision. Creatures left without a floor are flagged until the DM lands them, and the fight reopens while they wait. The combat view returns the remaining map and a new `terrain` field. The web client validates both and describes every command in the log, with controls added in M7.4. The command body limit is now 8 KiB. No migration or new dependency.

Formatting, Clippy, 149 Rust tests including 13 against PostgreSQL 16, web lint, type checking, 255 unit tests and the production build passed locally. All 85 browser tests passed, 83 against a fresh API and database and two live-room checks against an API without a database. An earlier browser run beside Clippy and the build had two timeouts in the map editor tests. They passed without that load. The first CI run failed on a Clippy rule that the newer local version did not report. After a two-line fix with no behavior change, [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/53030618045) passed on the pull request. The browser tests were not rerun after that fix.

## M7.4 — destruction controls

**Merged at `b8867d4` via [PR #44](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/44).** The [terrain panel](M7_TERRAIN.md#m74-destruction-controls) in a saved fight supports optional HP presets, corrections, final damage and breaking an object. A local preview lists selected squares, affected creatures and objects. Confirming sends one revision-checked command. The map marks unsupported creatures and the DM can land each with final damage. Confirmed losses persist in the map and log.

[Unit tests](../apps/web/src/features/combat/destruction.test.ts) cover presets, damage guidance, multi-square creatures, support and landing checks. The [database browser tests](../apps/web/tests/terrain.spec.ts) exercise keyboard selection, confirmation, phone width, reopening a pending fall and a stale tab. Run with the door and targeting tests. No change to the M7.3 API or storage. Local checks passed for 260 web unit tests and 11 browser tests across terrain, doors and targeting. The first phone run exposed a changing accessible name on the expand button. The label now stays the same in both states. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/53076621849) passed on the pull request.

## M7.5 — linked supports

**Merged at `9f3a432` via [PR #45](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/45). This completes M7.** A [collapse link](M7_TERRAIN.md#m75-linked-supports) connects a standing object to floor squares in a saved fight. A direct break or damage reaching zero drops those squares in the same revision. Rust rejects overlapping links, loops and unsafe cascades. No schema migration is needed. The DM still decides each landing and any damage. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/53077624102) passed on the pull request. It skips the database browser tests, including the terrain tests, so run them locally after terrain changes.

The end-to-end check used four API processes with the same PostgreSQL database. A creature walked, opened a door and kept walking. A 30 HP support survived 29 damage. The last hit dropped two balcony squares without affecting the creature below. Retrying the hit after a restart applied it once. The landing, ten history entries and untouched source map survived another restart.

Local verification included 261 web unit tests and 12 Chromium tests covering saved doors, targeting and terrain. The linked bridge test checks the final hit sends exactly one command and the log still identifies the collapse after reload.

## M8.1 — permission and projection foundation

**Merged at `437dba8` via [PR #46](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/46).** The [multiplayer specification](M8_MULTIPLAYER.md) records the invitation decision, room membership, exclusive ownership, manual reveal and role matrix. Rust has a separate allowlisted audience DTO, tests the same fight for DM, player and spectator, and checks ownership before prospective commands. Unrevealed creatures and hidden geometry are excluded from player and spectator payloads; hidden changes do not expose a global revision. No route, migration, new dependency or production authentication is introduced. M7 visuals remain static by request.

Local checks passed: Rust formatting and Clippy, 146 workspace tests (including seven new permission/projection tests), 14 PostgreSQL 16 tests (including the saved-fight audience and local-route denial test), web lint, type checking, 261 web unit tests and production build. Browser tests were not rerun locally because no runtime UI changed. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/53132101818) passed on the pull request.

## M8.2 — guest invitations and read-only snapshots

**Merged at `260d74e` via [PR #47](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/47).** The [guest API](M8_MULTIPLAYER.md#m82--guest-api) adds opt-in DM room operations and a separate loopback guest listener. Invitations and sessions expire and can be revoked. PostgreSQL retains the original saved fight across room closure and process restart. Rooms themselves are process-local. This step had no guest screen, live updates or player writes.

Local verification passed for Rust formatting, Clippy, 148 workspace tests, 14 PostgreSQL tests, web type checking and 261 web unit tests. The saved-fight test races two redemptions and checks room isolation, role filtering, revocation and closure through in-process routers. Browser tests were left to CI. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/53133170747) passed on the pull request.

## M8.3 — live snapshots and player turns

**Merged at `afe44aa` via [PR #48](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/48).** [Guest synchronization](M8_MULTIPLAYER.md#m83--live-snapshots-and-player-turns) adds authenticated WebSocket updates and scoped spend/end-turn requests on the loopback guest listener. Sessions recover the latest filtered view on reconnect. Movement and door use stay with the DM pending a hidden-blocker policy ([ADR-044](DECISIONS.md)). M8.4 added the guest screen and automatic DM refresh.

Local checks passed for formatting, Clippy, 148 Rust workspace tests, 14 PostgreSQL tests, TypeScript and 261 web unit tests. The saved-fight integration test uses a real WebSocket for silent hidden damage, turn updates, reconnect and revocation, and in-process HTTP for concurrent duplicate commands, stale input, changed retries, spectator denial and DM history. Browser checks were left to CI. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/53134651747) passed on the pull request.

## M8.4 — local multiplayer UI

**Merged at `0bfde68` via [PR #49](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/49).** The [lobby and guest table](M8_MULTIPLAYER.md#m84--local-lobby-and-guest-table) support invitation management, per-member reveal, filtered 3D views and player turns. Guest sessions survive socket interruptions within the same tab. While the Multiplayer panel is open with a room, the DM screen refreshes the fight every two seconds.

The [guest browser test](../apps/web/tests/multiplayer.spec.ts) covers one player and one spectator: a live reveal, a lost reply, a turn change and revocation. It needs `VTT_EXPECT_GUEST=1`, so CI skips it, and no run is recorded for this step. [CI](https://github.com/JuliusNickson/D-D-Visual-Tool/actions/runs/53137937134) passed on the pull request. A check of main at `0bfde68` on 2027-01-02 passed 149 Rust workspace tests, 263 web unit tests, lint and type checking. The PostgreSQL and browser tests were not run in that check.

## M8 acceptance — passed locally on 2027-01-02

The [five-player browser scenario](M8_MULTIPLAYER.md#five-player-acceptance) ran against Rust, disposable PostgreSQL 16 and Chromium on one machine. A DM and five separate player contexts shared the Lantern Tavern. Each guest received five visible characters and only their own private resources. Damaging the hidden sixth combatant produced no guest frames during a 2.5-second observation. The test also checked that no guest requested editor sessions or history.

The first run revealed a flaw in how the test simulated lost replies. Replaying a request through Playwright returned 404 before it committed. The test now uses the browser's original request, discards a successful 204 and disconnects the socket. The player reconnected and retried the same intent. The saved revision advanced once. All five players ended their own turns and the DM completed the enemy turn. Every screen reached round two.

After DM reload, revocation disconnected the selected player. Restarting the server cleared the room and preserved the complete combat view. Five fresh invitations restored play in a new room for that fight. The next player turn advanced correctly. This covers loopback browser contexts. Physical devices, remote access and a human playtest remain unverified.

## M9 — local QA and playtest preparation

[Ruined Waystation](M9_PLAYTEST.md) is available in saved Combat. The launcher creates a 20 × 20 map, five heroes, four enemies, a locked gate, an elevated archer and a destructible six-square bridge. The DM tracks the pressure plate, rubble costs, save decisions and victory condition. The [browser checks](../apps/web/tests/waystation.spec.ts) are opt-in.

Local results on 2027-01-02

- Chromium with software WebGL passed split movement, door interaction, attack distance and sphere preview, a save roll with DM-applied damage, condition expiry, collapse, landing, reload, keyboard camera switching and a 390 px viewport overflow check.
- In a separate fight the guest saw the archer after reveal, reconnected, passed the turn to the DM and reached round two. The completed fight survived reload.
- The first restore failed because PostgreSQL 17 tools emitted a setting unrecognized by PostgreSQL 16. The repeat with 17.12 clients and server passed. A custom dump restored to a new database. Ordered JSON exports of all four application tables matched byte for byte. Chromium reopened revision 15 with Orla active, all 15 events and six collapsed cells.
- Five-player acceptance passed again on PostgreSQL 17.12. The saved fight had 11 consecutive events at revision 11. Sampling the debug Rust process every 250 ms before and after restart gave 5.06 CPU seconds over 50.05 sampled seconds, with a peak sampled resident set of 20.8 MiB. This excludes the database and browser.
- Fourteen local command requests took 34.8 ms median and 81.9 ms maximum from browser request to response end. A short camera sample took 683 ms for 30 animation frame intervals. WebGL buffer creation calls rose from 187 to 191 and texture creation calls stayed at four. These counts measure allocations, not live GPU memory. Software rendering and a single local run cannot establish device performance.

## Next task

**M9 human playtest** · Follow the [session and release checklist](M9_PLAYTEST.md#human-playtest-and-release-checklist) with a DM and five people on representative hardware. Record real usability and performance observations, fix blockers and retest before closing M9. No human session or public deployment has been verified.
