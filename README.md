# D-D Visual Tool — Tactical Tabletop

An original combat-focused D&D-compatible virtual tabletop with a Rust backend and React/TypeScript and Three.js visualization. Explore the offline battlefield, move a shared token in the live demo room, or build multi-level maps and reusable combat profiles. The optional local DM library supports saved maps, profiles, skirmish practice and saved fights with initiative, HP, targeting, conditions and breakable terrain. No official D&D affiliation.

## Prerequisites

- Stable Rust via [rustup](https://rustup.rs/) (Cargo, rustfmt and Clippy).
- Node.js 22.12+ recommended; 20.19+ also supported by the chosen Vite line.
- Git, Docker Desktop or Docker Compose for integration with PostgreSQL.
- Blender 4.3+ optional, only for asset generation.
- A WebGL-capable browser.

## Run locally

From the repository root, use two terminal sessions. Leave `DATABASE_URL` unset for the in-memory demo. Docker is optional unless you want to test PostgreSQL.

**Terminal 1 — Rust API**

```sh
cargo run --locked -p server
```

**Terminal 2 — frontend**

```sh
cd apps/web
npm ci
npm run dev
```

Open the [workshop](http://127.0.0.1:5173/) and choose a mode.

| Navigation | What you can do |
| --- | --- |
| [Battlefield](http://127.0.0.1:5173/battlefield) | Explore the offline preview. Select Warden, the raised Sentry or a tile. There is no movement in this mode. |
| [Live room](http://127.0.0.1:5173/battlefield/live) | Open two tabs on the same flat map. Both control the Scout. The Sentry stays fixed. |

In **[Maps](http://127.0.0.1:5173/maps)**, inspect the 12×10 Lantern Tavern template. Switch between all floors, ground, the 5-foot landing and the 10-foot balcony. In top-down view, select tile (8, 3) on the ground and balcony to compare elevations. The landing is at (8, 6). This bundled example works without PostgreSQL or a room connection. Choose **New map** to start a blank or stone-filled draft, or **Copy Lantern Tavern** to edit a local copy. Enable the [local library](#local-dm-library) for saved maps.

### Character profiles

Open [Profiles](http://127.0.0.1:5173/profiles) to browse original player and enemy examples, review their attacks and stats, or import and export [profile JSON](docs/M3_PROFILES.md). The examples and file preview work offline. Choose **New profile** or **Edit copy** to author a definition. Enable the [local DM library](#local-dm-library) to save. Without the library, export your edits before leaving.

To check independent HP, select **Cinder Hound → Edit copy**, save it and choose **Start practice**. Enter 7 for final damage and select **Damage A**. A should show 17/24 HP and B should show 24/24 HP. The saved profile still has 24 maximum HP. See [practice behavior](docs/M3_PROFILES.md#practice).

### Edit a floor

1. Pick a name and dimensions from 1 to 40 cells on each axis. **Create map** opens a local draft. A server save requires a nonempty name and at least one surface.
2. Paint or erase with a click or drag. Each stroke is one undo step. **Fill** previews a connected region and changes empty cells to stone or stone to empty. Intact walls, closed doors and stair runs stop the fill. Erasing support requires confirmation before attached objects are removed.
3. Focus the board and use arrows and Enter to edit. Escape cancels a stroke or preview. Hold Space and drag to pan, or select **Pan**. Right-drag orbits, the wheel zooms, Q/E rotate, T toggles top-down and R resets. **Preview** shows the complete map, including elevated floors.
4. Choose **Active level** or press [ and ] to work from −4 to 8. Each level is 5 feet. **Active only** hides lower floors. Higher floors stay hidden until you switch levels or preview.
5. Pick a piece from the palette (**Pieces** on small screens). Point near an edge to place a wall or door. Click an occupied boundary and confirm **Replace** to change its type. For stairs or a ramp, place two landings two squares apart, one level apart. Clear the middle square on both levels. Start on the lower landing and press F to aim toward the upper one.
6. Use **Select** and the inspector to move, rotate, rename a start, change an initial state or delete a piece. Placement errors keep the original object. Click again, use the arrows or press Escape to release a rejected target.
7. Use Ctrl/Cmd+Z to undo, Ctrl/Cmd+Shift+Z to redo, and Ctrl/Cmd+S to save. The last 100 edits are available during the session. **Export JSON** downloads the portable document.

### Exchange a map

Choose **Export JSON** in the editor to download a valid map. From **Maps → Import JSON**, choose the file and check its name, dimensions and object counts. **Open unsaved copy** starts a separate draft with an empty undo history. The original stays in place. Save explicitly to create a new library ID at revision 1. The copy keeps its internal piece IDs so the contents can be compared.

Files must be UTF-8 JSON, version 1, at most 2 MiB, with at least one surface. Unknown fields, duplicate IDs, unsupported assets and invalid placements are rejected before opening. The file excludes library credentials, metadata, drafts and camera state. An invalid file leaves existing drafts intact.

### Recover a draft

**Draft saved locally** means the latest edit reached IndexedDB. **Unsaved changes** means the PostgreSQL copy has not been updated. Return to Maps in the same profile and origin to restore a draft, keep it for later or discard it. Restoration never saves to the server. Use **Save As** if the original changed or was deleted. Closing before a local write completes can lose recent work. Clearing browser data removes local drafts.

In **Live room**, select the Scout on the map or in the roster. Click an adjacent empty square or focus the map and press **Shift + an arrow key**. Each move is one cardinal step. From spawn, try east to `(10, 9, 0)` and watch both tabs update. Restart the Rust API to reset the room. Reloading a tab keeps the current room positions.

Vite proxies `/health` and `/api` requests to the [Rust API](http://127.0.0.1:3001/health) on port 3001. The sidebar WebSocket indicator reports the version handshake. The live map has its own [room connection](docs/M1_BACKEND.md) and status. “Database: not configured” is expected for the in-memory demo.

### Add local PostgreSQL

Use a separate shell at the repository root. Stop the previous Rust API before starting another on port 3001. Create `.env` only if it does not already exist.

```sh
test -f .env || cp .env.example .env
docker compose up -d --wait postgres
# bash/zsh: load local-only environment values
set -a
source .env
set +a
cargo run --locked -p server
```

In PowerShell, use the following commands with the repo’s local defaults.

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
docker compose up -d --wait postgres
$env:DATABASE_URL = ((Get-Content .env | Where-Object { $_ -match '^DATABASE_URL=' }) -split '=', 2)[1]
cargo run --locked -p server
```

Compose reads `.env` automatically. The Rust process needs `DATABASE_URL` in its environment to connect and apply SQLx migrations. The demo room still lives in memory. Keep `.env` ignored and use the example credentials only on localhost. If you change the API port, set `VTT_API_URL` in the Vite shell before startup.

### Local DM library

The library is off by default. For local development, follow the PostgreSQL steps above and set one flag in the API terminal before starting the server. Maps connects automatically without a key prompt.

```powershell
$env:VTT_LOCAL_EDITOR = '1'
cargo run --locked -p server
```

In Bash or zsh use `VTT_LOCAL_EDITOR=1 cargo run --locked -p server`. Open [Maps](http://127.0.0.1:5173/maps) using the exact 127.0.0.1 address. For a different Vite port set `VTT_EDITOR_PORT` in the API terminal. Reload Maps after restarting the API.

Choose **New map** for a 1–40 cell stone rectangle on each axis or **Copy Lantern Tavern**. Open a saved map to rename, save, duplicate, reload or delete it by typing its saved name. After a stale edit, use **Save As** to preserve your version or **Reload** to discard it.

Only enable this on a trusted development machine. Anyone using the enabled local preview can manage every saved map. Keep both servers on loopback and do not share or tunnel the preview. Restart the API without the flag to turn off access. This development session does not provide user accounts or per-map roles.

### Compare a test encounter

1. Enable the [local DM library](#local-dm-library), copy Lantern Tavern and save it. Choose **Create test encounter** on the saved map. Confirm the revision. The API keeps one read-only copy for this local DM session across all tabs.
2. Select **Edit source map**. Use **Select** on the south door at (5, 9, 0), open it, move a wall and save. Choose **View test encounter**. Use the two revision buttons to compare the scenes and the table to check each change.
3. If a different tab saved a change, choose **Refresh comparison**. A stale creation request leaves the previous copy in place. Reload the source before creating another test.

The encounter survives source deletion. A new test replaces it, and an API restart clears it. The viewer URL or the current tab’s shortcut can reopen the copy while it exists. These snapshots have no live tokens or combat turns. The shared movement demo runs separately.

### Test movement and elevation

The [M4.2 walking exercise](docs/M4_MOVEMENT.md#try-the-api) uses the local editor API and the bundled Lantern Tavern. PostgreSQL is optional.

1. Start the API with `VTT_LOCAL_EDITOR=1` and open [Walk practice](http://127.0.0.1:5173/battlefield/walk). Choose **Start walk**. Starting replaces a walk open in another tab. Reloading the page reopens it.
2. Blue tiles are reachable. Point at one to measure the route, click to choose it, then **Confirm move**. Only a confirmed move spends movement.
3. With the map focused, arrows aim along the grid, `[` and `]` change floor, Enter chooses and Enter again confirms. Escape cancels. The camera keys still work.

With the editor disabled, the page still shows the tavern without a walker.

With a [local DM library](#local-dm-library), open [Skirmish](http://127.0.0.1:5173/battlefield/skirmish) to place saved creatures on a saved map. The [screen](docs/M4_MOVEMENT.md#skirmish-screen) supports walking, flying, teleporting, pushing and logged DM overrides. Choose a creature and a movement type, check the server preview, then confirm. A server restart clears the active skirmish.

### Test initiative and turns

The [M5.1 combat core](crates/combat-core/src/skirmish/combat.rs) runs in Rust. It tracks manual initiative, rounds, pause and resume, and each creature’s movement and actions. A creature can react before its first turn. Its reaction becomes available again at the start of its own turn.

Run the focused tests from the repository root. They require neither PostgreSQL nor a running server.

```sh
cargo test --locked -p combat-core skirmish::combat
```

With the [local DM library](#local-dm-library) running, open [Combat](http://127.0.0.1:5173/battlefield/combat). Choose a saved map, place saved creatures and enter initiative scores. Use **Earlier** to break ties, **Save combat draft** to capture the encounter and **Start combat** to open round one. [Run and reopen a fight](docs/M5_COMBAT.md#run-a-fight). Skirmish remains separate for free movement practice.

To [check combat HP](docs/M5_COMBAT.md#hit-points), place two copies of one creature. During active combat, select the second copy in initiative, set **Temp HP** to 7, then apply 10 **Final damage**. Only the second copy should lose 3 HP. Reload, check both totals, then use **Healing** to restore the lost HP.

To test [typed damage](docs/M5_COMBAT.md#typed-damage-and-outcomes), use a saved copy of Mira Ashfall with cold resistance. Choose **Typed damage**, enter 3 cold, add another 3 cold and apply the hit. Expect 3 damage total. At zero HP, choose **Unconscious** or **Defeated** and reopen the fight to check the decision.

To test dice and the [combat log](docs/M5_COMBAT.md#combat-log), roll 2d6 with **Apply as damage to** ticked, then choose **Correct HP** and give a reason. Reload and check that the log lists both.

To [preview targets](docs/M6_TARGETING.md#m63-ruler-and-areas), open **Ruler & areas** in a saved fight. Select an ability, choose a sphere and pick a tile. Check the suggested targets below the board. Choose **Review HP** for one checked creature to open its damage controls. The preview itself spends nothing.

To [track conditions](docs/M6_TARGETING.md#m65-running-conditions), select a creature in an active fight and choose **Add condition**. For example, give it **Stunned** until the end of its next turn. Check the initiative badge and zero movement. Advance past that turn, then reload and check the combat log.

To [use a door](docs/M7_TERRAIN.md#m72-door-controls), start a fight on a map with a door between two rooms. Walk a creature next to it, open it from the **Doors** panel and keep walking. The first use each turn is free.

To [break objects and collapse floors](docs/M7_TERRAIN.md#m74-destruction-controls), open **Terrain & destruction** above the map in an active fight. Assign HP, enter damage or break an object directly. **Preview collapse** shows the squares, objects and creatures at risk before you confirm. **Pending falls** lets you choose a landing and final damage for each creature.

To [link a bridge to its support](docs/M7_TERRAIN.md#m75-linked-supports), choose an object, assign optional HP, select **Link floor to object** and save the chosen squares. Breaking the support drops those squares in the same revision.

### Invite players locally

The optional lobby gives players and spectators their own filtered view of a saved fight on this computer. Set up the [local DM library](#local-dm-library) first and stop the running API. From the repository root, build the guest screen and restart the API with a guest port.

```sh
# Bash or zsh
npm --prefix apps/web run build:guest
VTT_LOCAL_EDITOR=1 VTT_GUEST_PORT=3012 cargo run --locked -p server
```

```powershell
npm --prefix apps/web run build:guest
$env:VTT_LOCAL_EDITOR = '1'
$env:VTT_GUEST_PORT = '3012'
cargo run --locked -p server
```

Open a saved fight, expand **Multiplayer** and choose **Create room**. Issue an invitation, open the guest table in a separate browser context and paste the code. Players can spend resources and end their turn. The DM handles movement and doors. Restarting the API clears rooms and invitations but keeps the fight. See the [lobby guide](docs/M8_MULTIPLAYER.md#m84--local-lobby-and-guest-table).

### Play the Ruined Waystation

With the local DM library running, open [Combat](http://127.0.0.1:5173/battlefield/combat) and choose **Playtest · Ruined Waystation → Start waystation playtest**. Each launch saves a fresh map, nine profiles and an active combat. Use a test database. See the [DM guide and restore drill](docs/M9_PLAYTEST.md).

### Checks

Run from the repository root. Stop any running Vite process in this checkout before reinstalling dependencies with `npm ci`.

```sh
cargo fmt --all -- --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --locked --workspace
# With a dedicated local development DB and DATABASE_URL:
cargo test --locked -p persistence --test postgres_smoke -- --ignored
cargo test --locked -p server --test library -- --ignored

cd apps/web
npm ci
npm run lint
npm run typecheck
npm run test
npm run build
npx playwright install chromium
npm run test:e2e
```

### Live browser checks

The default Playwright run starts or reuses Vite and covers the offline battlefield, tavern, library, layered editing, recovery and portable character profiles. It skips the API handshake, shared movement, walking exercise and workflows that need PostgreSQL. [CI](.github/workflows/ci.yml) uses this default and runs PostgreSQL migration and library integration tests separately.

For the two live room tests, start a **fresh Rust API** with `DATABASE_URL` unset. The handshake expects an unconfigured database. The movement test requires the spawn positions and leaves the Scout at `(10, 10, 0)`. Restart the API before each repeat and avoid moving the Scout in other tabs during the test.

Run one of these from the repository root in a second terminal.

```sh
# Bash or zsh
VTT_EXPECT_API=1 npm --prefix apps/web run test:e2e
```

```powershell
$previous = $env:VTT_EXPECT_API
$env:VTT_EXPECT_API = '1'
try { npm --prefix apps/web run test:e2e } finally { $env:VTT_EXPECT_API = $previous }
```

Run the database browser tests separately against a fresh, disposable [local DM library](#local-dm-library). In the test shell set `VTT_EXPECT_LIBRARY=1`. Leave `VTT_EXPECT_API` unset. Run `npm --prefix apps/web run test:e2e -- combat.spec.ts targeting.spec.ts doors.spec.ts terrain.spec.ts library.spec.ts floors.spec.ts geometry.spec.ts portable.spec.ts template.spec.ts encounter.spec.ts profiles.spec.ts stacked-picking.spec.ts walking-contract.spec.ts skirmish.spec.ts`. This also replaces the active practice walk. It creates and deletes test maps and profiles. It checks stale edits, independent imports, delayed saves across tabs, encounter isolation and HP changes. The [profile test](apps/web/tests/profiles.spec.ts) attaches `profile-practice.png`. The [tavern test](apps/web/tests/encounter.spec.ts) writes `tavern-comparison.png` under Playwright’s test results. A later run replaces that directory.

The [five-player acceptance test](docs/M8_MULTIPLAYER.md#five-player-acceptance) starts and restarts its own API with a disposable database. Run it separately from the guest lobby test.

The guest lobby test needs the [multiplayer setup](#invite-players-locally) running against a disposable database. CI skips it. In the test shell set `VTT_EXPECT_GUEST=1`, then run `npm --prefix apps/web run test:e2e -- multiplayer.spec.ts --workers=1`.

See the [M1 acceptance record](docs/CURSOR_HANDOFF.md) for coverage and [project status](docs/PROJECT_STATUS.md) for results.

## Development workflow

Read [AGENTS.md](AGENTS.md) and [architecture](docs/ARCHITECTURE.md), [game rules](docs/GAME_RULES.md) and [development plan](docs/DEVELOPMENT_PLAN.md). Use small branches/PRs. Cursor follows the scoped .cursor/rules alongside AGENTS.md; Codex can work in a separate worktree. The M1 demo accepts movement on loopback only. Keep API and web ports private. The room resets on restart.

## Product and design choices

- Combat-first browser VTT for one DM and approximately five players.
- True 3D geometry with orthographic tactical presentation; game movement is logical and discrete.
- Rust authoritative engine; React + Three.js / React Three Fiber client.
- Aurora and Obsidian remain separate for full character progression and lore. Initial integration is manual/import-based.
- Semi-automated rules: the DM adjudicates uncertain cases. No complete rules compendium.
- Development plan assumes two part-time developers; dates are estimates.

## Contents

| File | Purpose |
| --- | --- |
| docs/PROJECT_STATUS.md | Shipped work, checks and remaining gaps |
| docs/CURSOR_HANDOFF.md | Current Cursor priorities and M1 acceptance record |
| [docs/M3_PROFILES.md](docs/M3_PROFILES.md) | Character profiles, portable files, revision checks and independent HP |
| [docs/M4_MOVEMENT.md](docs/M4_MOVEMENT.md) | Movement rules, skirmish API and the Lantern Tavern stair route |
| [docs/M5_COMBAT.md](docs/M5_COMBAT.md) | Saved fights, turns, HP, dice, combat log and the combat API |
| [docs/M6_TARGETING.md](docs/M6_TARGETING.md) | Range, cover, area previews and conditions |
| [docs/M7_TERRAIN.md](docs/M7_TERRAIN.md) | Doors, breakable objects, collapsing floors and linked supports |
| [docs/M9_PLAYTEST.md](docs/M9_PLAYTEST.md) | Ruined Waystation, backup verification and playtest checklist |
| [docs/M8_MULTIPLAYER.md](docs/M8_MULTIPLAYER.md) | Roles, visibility, invitations, the guest API and the local lobby |
| [docs/M1_BACKEND.md](docs/M1_BACKEND.md) | Live demo room and its protocol |
| [docs/M2_MAP_EDITOR.md](docs/M2_MAP_EDITOR.md) | Approved editor decisions, template schema and API, and acceptance scenario |
| AGENTS.md | Shared agent operating instructions |
| .cursor/rules/ | Focused editor rules |
| docs/ARCHITECTURE.md | System boundaries, state, protocol and deployment |
| docs/DEVELOPMENT_PLAN.md | Milestones, tasks, dependencies, acceptance criteria |
| docs/GAME_RULES.md | Gameplay contract and edge cases |
| docs/ART_DIRECTION.md | Visual style, lighting, UI and asset priorities |
| docs/ASSET_STANDARDS.md | Geometry, coordinates, metadata, file naming and QA |
| docs/BLENDER_PIPELINE.md | Codex-driven procedural Blender workflow |
| docs/DECISIONS.md | Adopted and pending decisions |
| scripts/blender/generate_starter_kit.py | Example generator for modular GLB assets |
| scripts/blender/validate_kit.py | GLB container and manifest checks |

This local prototype supports map authoring, saved combat run by one local DM and a separate movement demo. The optional [multiplayer lobby](#invite-players-locally) runs on a separate loopback port. The project contains no production user authentication, copyrighted rulebook text, or third-party game assets. The demo is intended for local use only.

## Start a Cursor session

> Read AGENTS.md, docs/PROJECT_STATUS.md, docs/CURSOR_HANDOFF.md and docs/DEVELOPMENT_PLAN.md. Check main and open PRs, then work on the next unclaimed web task. Coordinate generated types with Codex. Preserve the local battlefield preview and the live room. Report which checks ran and what still blocks the active gate.

## First asset-agent prompt

> Read AGENTS.md, docs/ART_DIRECTION.md, docs/ASSET_STANDARDS.md and docs/BLENDER_PIPELINE.md. Run the example generator in Blender using a fresh output directory. Validate the GLB files and manifest, then suggest a small iteration to improve the stone kit. Keep the existing dimensions and pivots stable; do not overwrite hand-authored models.

## Included asset sample and verification

The eight original Blender starter models and their manifest live in `assets/generated/starter-kit/`. The preview loads models by catalog ID. The build includes only those eight GLBs and their manifest. Restart Vite after regenerating a model. A floor tile spans one logical cell. Collision and movement rules belong to Rust.
