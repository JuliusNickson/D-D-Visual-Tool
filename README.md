# D-D Visual Tool — Tactical Tabletop

A combat-focused D&D-compatible virtual tabletop built with Rust, React and Three.js. The goal is to let one DM run a five-player encounter on a 3D battlefield with an orthographic camera. This is an independent project with no official D&D affiliation.

**M1 in progress** — The 3D preview supports camera controls and selection. The next step is to show the same server-confirmed token movement in two browsers. See [project status](docs/PROJECT_STATUS.md) and [Cursor’s next task](docs/CURSOR_HANDOFF.md).

## Prerequisites

- Stable Rust via [rustup](https://rustup.rs/) (Cargo, rustfmt and Clippy).
- Node.js 22.12+ recommended; 20.19+ also supported by the chosen Vite line.
- Git, Docker Desktop or Docker Compose for integration with PostgreSQL.
- Blender 4.3+ optional, only for asset generation.
- A WebGL-capable browser.

## Run locally

From the repository root, use two terminal sessions.

**Terminal 1 — Rust API**

```sh
cargo run -p server
```

**Terminal 2 — frontend**

```sh
cd apps/web
npm ci
npm run dev
```

Open http://127.0.0.1:5173 and choose **Open battlefield**. The sidebar checks http://127.0.0.1:3001/health and the version handshake at `/api/v1/ws`. Vite proxies these to Rust. The current map is a local preview. A connected sidebar indicates the API is reachable.

### Try the battlefield

- Click a tile or select Warden from the roster. Switch to top-down view and click Sentry on the elevated platform. Check the selected token and elevation in the readout.
- Drag with the left button to pan, drag with the right to orbit, and scroll to zoom.
- Focus the map for keyboard controls. Arrows pan, + and − zoom, Q and E turn 90°, T toggles the view and R resets the camera.

### Add local PostgreSQL

```sh
cp .env.example .env
docker compose up -d
# bash/zsh: load local-only environment values
set -a
source .env
set +a
cargo run -p server
```

The server connects and applies SQLx migrations on startup when DATABASE_URL is set. Default local-only password is documented in .env.example; do not deploy these values. Keep the actual .env ignored. The DB binds localhost. Set VTT_API_URL if you change API port. No network deployment is supported yet.

### Checks

```sh
cargo fmt --all -- --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --locked --workspace
# With a dedicated local development DB and DATABASE_URL:
cargo test --locked -p persistence --test postgres_smoke -- --ignored

cd apps/web
npm ci
npm run lint
npm run typecheck
npm run test
npm run build
npx playwright install chromium
npm run test:e2e
# With a running development API and DATABASE_URL unset
VTT_EXPECT_API=1 npm run test:e2e
```

CI configuration runs Rust, SQL migration smoke, frontend unit/build, and browser checks on pushes to main and pull requests. See docs/PROJECT_STATUS.md for actual local test results and remaining decisions.

## Development workflow

Read [AGENTS.md](AGENTS.md) and the [development plan](docs/DEVELOPMENT_PLAN.md). Work in small branches with one owner per contract. Cursor handles the web client. Codex handles Rust, generated types, procedural assets and integration reviews. Keep the development servers on loopback.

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
| docs/CURSOR_HANDOFF.md | Next implementation steps and acceptance test |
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

The initial application is a development scaffold, not a usable combat system. It contains no production user authentication, copyrighted rulebook text, or third-party game assets. The demo is intended for local use only.

## Start a Cursor session

> Read AGENTS.md, docs/PROJECT_STATUS.md and docs/CURSOR_HANDOFF.md. Check the current branch and implement the first unfinished M1 step. Preserve the local battlefield preview and use the Rust contract for live state. Report which checks ran and what still blocks shared movement.

## First asset-agent prompt

> Read AGENTS.md, docs/ART_DIRECTION.md, docs/ASSET_STANDARDS.md and docs/BLENDER_PIPELINE.md. Run the example generator in Blender using a fresh output directory. Validate the GLB files and manifest, then suggest a small iteration to improve the stone kit. Keep the existing dimensions and pivots stable; do not overwrite hand-authored models.

## Included asset sample and verification

The eight original Blender starter models and their manifest live in `assets/generated/starter-kit/`. The preview loads models by catalog ID. The build includes only those eight GLBs and their manifest. Restart Vite after regenerating a model. A floor tile spans one logical cell. Collision and movement rules belong to Rust.
