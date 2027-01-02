# Architecture

## 1. Product boundary

This document describes the target system. The [current implementation](PROJECT_STATUS.md) supports a local DM library, a bundled map template, the offline battlefield and one local demo room. Saved combat encounters persist in PostgreSQL. M8 adds an opt-in loopback guest listener with role-filtered views, expiring invitations, live updates, player turns and a DM lobby. Remote hosting and campaigns remain planned.

One campaign contains reusable maps, character templates, assets and encounters. A DM builds a battlefield, spawns combatants, starts a room, controls hidden information, and adjudicates combat. Players join with assigned characters and request movement/actions. Full character leveling and lore management remain in Aurora/Obsidian. In-person screen mode may show party-filtered state without control.

## 2. Stack and dependency direction
- Web: React + TypeScript + Vite, Three.js/R3F/Drei, Tailwind/shadcn UI; Zustand for room state, TanStack Query for CRUD; GSAP optional.
- Server: stable Rust, Axum, Tokio, Serde, SQLx, PostgreSQL; REST for CRUD, WebSocket for room commands and state changes.
- Persistence: relational ownership with versioned JSONB content/snapshots, private object storage for production assets.
- Tests: Rust unit/integration/proptest, Vitest, Playwright. GitHub Actions and Docker Compose.
- Optional later: a pure Rust WASM adapter for local path previews; not required for M0 or M1.

```mermaid
flowchart TD
  DM[DM UI] --> WEB[React and Three.js]
  PL[Player UI] --> WEB
  WEB --> API[REST and WebSocket gateway]
  API --> ROOM[Single-writer room service]
  ROOM --> CORE[combat-core]
  CORE --> GRID[grid-engine]
  ROOM --> PERSIST[Persistence adapters]
  PERSIST --> DB[(PostgreSQL)]
  API --> ASSET[Authorized asset delivery]
```

## 3. Repo layout (planned)
```text
apps/web/src/
  app/                  # routes, app providers
  features/             # campaigns, maps, profiles, rooms, combat
  engine/               # R3F scene, input, camera, overlays, asset cache
  stores/               # revisioned room state and local UI state
  services/             # API and WebSocket adapters
shared/                 # Rust-generated protocol.ts, demo-snapshot.json and lantern-tavern.ts
crates/
  grid-engine/          # surface graph, costs, line of sight, geometry
  combat-core/          # rules, commands, events, encounter aggregates
  protocol/             # serialized envelopes and public DTOs
  persistence/          # SQLx repositories and transaction adapters
  server/               # endpoints, auth, room actors, projection
  client-wasm/          # future optional pure logic adapter
assets/source/          # .blend or original sources
assets/generated/       # reproducible GLB output
scripts/blender/
docs/
migrations/
tests/
```
Dependency rule: server -> persistence/protocol/core; persistence -> domain types; combat-core -> grid-engine; grid-engine stays infrastructure-free; protocol DTOs hold no secrets. Use explicit domain-to-wire projections, not transparent serialization of the private aggregate.

## 4. Coordinates and map graph
Logical (x,y) are horizontal grid cells, z is elevation ticks (1 tick = 5 ft). Logical origin and positive axes fixed for each map. A surface node is (x,y,z); overlapping floors use separate z values. Use a distinct surface ID if two nodes share coordinates for a special reason. Walkable surfaces and edges represent allowed connections; walls/doors block edges, not necessarily cells. Stairs, ladders and ramps connect elevations. Flight is a separate traversal mode and occupancy check; don't connect every vertical node for walking.

Render positions in Three.js as (x+0.5, z, y+0.5) world units for cell-centered origins. Tile surface top is exactly z; ground thickness extends down. Edges are world coordinates on integer cell boundaries. R3F uses Y-up. Blender uses Z-up, with exporter axis conversion described in ASSET_STANDARDS. World-to-grid picking resolves the hit surface, not a rounded floor projection.

Use bounded maps initially (e.g. 40 x 40, z from -4 to +8), signed coordinates as appropriate, and validate all imported positions and object footprints. The editor exposes layer selection. Never infer gameplay collisions from decorative mesh geometry.

The [M4 movement adapter](M4_MOVEMENT.md) converts validated template geometry into a deterministic grid-engine graph. The validator supplies the same barriers and prop-free cells used by editor connectivity hints. The walking graph applies footprint and diagonal rules. The grid crate has no dependency on authoring documents or mesh data.

A [skirmish](M4_MOVEMENT.md#m43-skirmish) captures saved terrain, profile speeds and footprints at creation. The adapter supplies bounds and floor layers to the flight graph. The grid engine checks crossings and landing support. Combat core owns occupancy, independent balances, push and teleport outcomes and the override log. The local editor serializes confirmations under one revision across all creatures and modes. Previews never mutate the snapshot. Only the initial capture needs PostgreSQL.

The [M4.2 exercise](M4_MOVEMENT.md#m42-walking-exercise) is a separate in-memory turn behind the local editor guard. The server serializes requests to the active walk, projects only the bundled scenario and its reachable cells, and rejects stale revisions. The combat core holds the authoritative range for the current position. Preview and commit consult the same route tree. Rebuild the tree after each confirmed move and whenever movement rules or terrain eventually change.

## 5. Domain entities and lifecycle
| Entity | Key fields |
| --- | --- |
| Campaign | id, owner, members, rule_profile |
| CharacterTemplate | id, owner, name, AC, max_hp, speed_by_mode, stat modifiers, attacks/abilities, asset_id, external references |
| MapTemplate | id, campaign_id, schema_version, surfaces, edges, objects, spawn points |
| Encounter | id, map_template_id/version, copied terrain, participants, turn order, round, status, revision |
| Combatant | id, template snapshot/ref, owner, grid position, footprint, current_hp, temp_hp, conditions, resources |
| TerrainObject | id, type/definition ID, state, pose, hp, interaction config, collision/visibility metadata |
| Effect | id, source, target, duration trigger, typed modifiers |
| CombatEvent | room_id, seq, request_id, actor, type, payload, timestamp |
| Asset | id, revision, private storage key, manifest metadata, provenance |

Lifecycle: draft -> active -> paused -> active -> completed. Copy map and template data into encounter when spawned; edits to library content do not silently change ongoing encounters. Explicit synchronization requires confirmation. Combatant health/state only persists to original profile via explicit DM operation. Store current snapshot and event log transactionally; use a version per snapshot.

## 6. Command and network contract

The [M1 room guide](M1_BACKEND.md) defines the current local protocol. The demo uses only public fixture data. Saved fights already have persistence and, through the [guest API](M8_MULTIPLAYER.md), permission filtering. Production authentication and the general room contract below are planned.

Every room has one ordered writer (Tokio actor/channel or mutex-protected aggregate with short critical section). Authenticate connection, resolve membership and role on server. Command envelope includes protocol_version, request_id (UUID), room_id, expected_revision, type, payload. Actor identity derived from session, never trusted from body.
Example:
```json
{"protocolVersion":1,"requestId":"b8da37ee-e2cf-47ae-b801-8a32820d86c9","roomId":"demo","expectedRevision":12,"type":"move","payload":{"entityId":"00000000-0000-0000-0000-000000000001","destination":{"x":3,"y":5,"z":0}}}
```
Server validates input shape/limits, permissions, turn and current revision; computes path/cost or applies command; persists state + audit data atomically; broadcasts role-filtered view events only after commit. Retry request IDs return prior outcome, not a second effect. Bound idempotency retention (document retry window); reject stale revisions with resync instruction. If persistence fails, publish no successful mutation.
```json
{"type":"entity_moved","protocolVersion":1,"requestId":"b8da37ee-e2cf-47ae-b801-8a32820d86c9","roomId":"demo","revision":13,"entityId":"00000000-0000-0000-0000-000000000001","position":{"x":3,"y":5,"z":0}}
```
Use per-client stream sequencing or a filtered snapshot refresh on gaps; global revisions can skip due to hidden actions. Do not expose hidden details via error messages, counts, event logs, or secret asset URLs. Avoid broadcasting full internal aggregates. Commands may return a preview endpoint for legal moves and range using only authorized data; avoid hidden-obstacle oracle leaks.

## 7. Interface and permissions
M1 serves `GET /health`, `GET /api/v1/maps/demo`, the sidebar handshake at `/api/v1/ws` and the live socket at `/api/v1/rooms/demo/ws`. All clients share control of Scout. Rust serializes moves through one in-memory room lock. PostgreSQL is optional and stores no demo state.

REST (planned): /api/v1/campaigns, /maps, /characters, /assets, /encounters, /rooms, room invites and membership; query by authorized owner/campaign. WS: /api/v1/rooms/:id/ws. Use same-origin production proxy, TLS, secure session/token scheme, expiration and revocation. No secrets in URLs/logs. Invite codes should expire and be scoped; validate WebSocket origin and every message. Bound message size, map size, upload type/size, and rate. Use private files or token-gated asset delivery when assets reveal hidden state.
DM: edit terrain, spawn, reveal, override and resolve combat. Player: assigned tokens only and visible battlefield. Spectator: no writes. Check permission for every command including undo, history and measurement. Reconnect uses filtered snapshot and resumes; no hidden data in browser devtools.

### M8.1 internal permission boundary

[RoomPermissions](../crates/server/src/multiplayer.rs) binds trusted actor IDs to one saved fight. Its separate audience projection omits private terrain, source documents, exact unowned resources, hidden tokens, condition details, audit data and global revision. Read the [role matrix and invitation plan](M8_MULTIPLAYER.md). The [M8.2 guest API](M8_MULTIPLAYER.md#m82--guest-api) initially exposed invitation redemption and filtered reads on a separate opt-in loopback listener. Room management uses the local editor guard. The in-memory registry serializes invitation exchange and revocation and rechecks access after PostgreSQL reads. A player command precheck alone cannot authorize a mutation. Future room writers must resolve sessions, check membership atomically, and prevent hidden-obstacle oracles before executing or returning details.

### M8.3 guest synchronization

The [guest stream](M8_MULTIPLAYER.md#m83--live-snapshots-and-player-turns) refreshes per-member snapshots once a second. Room-scoped player spends and end-turn commands share the DM row lock and audit transaction. Recheck membership before applying commands or returning updates. Preserve the separate identity, visibility and retry checks when extending commands.

## 8. Frontend

The [profile library](M3_PROFILES.md) uses the same local DM session as Maps. The server owns profile IDs, ownership and revisions. PostgreSQL row locks protect edits and deletion. A portable document contains reusable combat defaults and inert notes. Live HP is kept separately.

[Profile practice](M3_PROFILES.md#practice) keeps one in-memory pair in the local editor. The API supplies IDs and a checked saved definition. The [combat core](../crates/combat-core/src/practice.rs) validates the target, revision and final damage before changing one HP value. The server serializes updates under a per-session lock. The practice ETag is independent of the profile revision. No practice command writes to the source or changes the M1 or M2 sessions.

The `/maps` view offers a [validated template](M2_MAP_EDITOR.md#template-format-v1) bundled at build time and a separate opt-in [local DM library](M2_MAP_EDITOR.md#saving-loading-and-portability). TanStack Query loads saved maps from the versioned HTTP API. The server issues an in-memory session automatically to the enabled local preview and checks it before storage access, revalidates stored documents, and locks rows for conditional updates and deletes. The viewer renders the saved terrain or bundled example. It filters surfaces, edge objects, props and spawns by level while retaining the camera. It sends no room commands.

The [test encounter](../README.md#compare-a-test-encounter) takes its source revision and document from one validated PostgreSQL row. Rust deep-copies the map into one in-memory slot owned by the enabled editor session. Only a successful capture replaces the slot. The guarded GET uses the stored copy without querying the source. The viewer loads the latest source independently, compares floors by coordinates and pieces by ID, and keeps the encounter readable if the source disappears. A session-storage shortcut holds only the encounter ID. It grants no access. No tokens, private state or room messages are added by this preview.

The workshop at `/` links to the local fixture at `/battlefield` and the live room at `/battlefield/live`. Both use the same scene and roster components. The live socket feeds a revisioned Zustand store. Selection, hover and camera controls stay local to each view. Animation interpolates confirmed positions. During a disconnect the client pauses movement and keeps the last scene until a replacement snapshot arrives.

Planned screens include campaign and character libraries, encounter prep and DM/player/spectator views. Use separate scene layers for surfaces, walls, props, tokens, overlays and camera/input. Use reusable instanced meshes and resource cleanup; don't store mutable Three.js objects in serialized state. Switch camera to top-down for precise targeting; allow pan/zoom/90-degree rotation.
The editor projects pointer rays onto the active logical elevation, including holes. Changing levels shifts the camera target vertically. Dimmed lower floors do not participate in picking. The editor validates object footprints and canonical edge slots for immediate feedback. Rust checks every saved document independently. It previews strokes and fills separately from the document. It keeps 100 edits in memory and writes versioned recovery records to IndexedDB. Import checks the raw byte limit before decoding, then validates the portable shape, catalog and geometry before displaying a summary. It starts a new document without a server ID. Export validates again, normalizes text and sorts a copy. Recovery copies are local to the browser origin and exclude editor credentials and undo history. Saving explicitly sends the portable document for Rust validation and revision checks. Combat undo is server-authorized (see GAME_RULES). Render selected elevation or cutaway roofs; selection must work independently of camera orientation.

## 9. Storage
Relational user, campaign, membership and assets tables; versioned map/template/encounter JSONB; snapshots plus combat_events unique(room_id, sequence) and unique scoped request id; server owns migrations and revision checking. Either persist all authoritative encounter state in a snapshot or define normalized child rows as canonical, not both as independent truth. Initial approach: snapshot as truth and projections for list views. Use transactions + optimistic revision compare; backups and restore drills before public deployment.

### M5.2a saved combat

[Migration 0004](../migrations/0004_saved_combats.sql) stores a private version 1 snapshot in `saved_combats`. The [Rust service](../crates/server/src/combats.rs) locks the chosen map and profiles for shared reading during capture. The immutable sources include source revisions, original positions, manual initiative and roster order. The mutable state holds phase, round, turn index, positions and balances. Since M5.3a, each turn can also store [current and temporary HP](M5_COMBAT.md#hit-points). An omitted HP field means full health and zero temporary HP, preserving version 1 saves. Maximum HP, resistances, vulnerabilities and immunities come from the captured profile. The snapshot keeps the DM decision per turn. A missing decision defaults to pending. A decision of unconscious or defeated requires zero HP. The [combat core](M5_COMBAT.md#combatant-health-in-rust) derives defeat from zero current HP on every load. Loading rebuilds the graph and initiative order from the copies and checks the restored roster against them. The library can change or disappear independently.

Creation writes revision 1. Later commands lock the encounter row, check the request ID and expected revision, run the core rules and commit the new state and one `combat_events` row together. The event records the accepted command, actor, request ID, revision and database time. The creation event refers to the immutable sources on the encounter. Recovery reads the current snapshot directly. Request IDs remain reserved for the life of the history. Creation retries identify the original encounter for the local DM. Command retries identify the original revision within that encounter. M5.3c stores roll results and HP corrections alongside the action in the event payload. Under the row lock, the service compares the original action and precondition before drawing dice. An identical retry returns the stored outcome and the latest snapshot. Earlier events have no outcome. No private audit rows enter the combat view. M5.3d adds a separate DM-only [history route](M5_COMBAT.md#combat-log) that projects each event to its public command and outcome in bounded pages. A player log needs its own filtered projection.

This is internal storage for the single local DM. The API must authorize access before calling it and project responses explicitly. Copied profiles can contain private notes. Existing movement practice, profile practice and demo rooms remain in memory.

### M6 saved combat targeting

The local DM's [targeting reads](M6_TARGETING.md#targeting-api) use captured abilities and the current saved board. The web client validates both responses against the roster and revision. Each measurement query also includes the actor, optional ability and aim, so a delayed reply cannot replace a different preview. The board draws instanced tiles from the returned cells and filters by the visible floor. The DM can change the marked creatures independently. Only the existing explicit combat commands write changes.

### M6 saved conditions

The [combat aggregate](../crates/combat-core/src/skirmish/combat/conditions.rs) validates condition IDs, roster membership, duration and concentration references on write and restore. The version 1 snapshot omits an empty list and defaults a missing list to empty. Its 64-condition limit and bounded notes leave room for all 32 combatants within the 64 KiB state budget. No migration is required. Movement restrictions are projected over stored balances. The same restrictions apply inside both Rust movement commands.

The condition ID is the fight revision that applied it. [Turn changes](M6_TARGETING.md#timing-and-history) update all countdowns together. The server records any removed IDs as the outcome of that command and returns the stored outcome on an identical retry. Only the local DM projection includes conditions and notes. The browser never runs its own expiry clock.

### M7.1 saved doors

The [combat aggregate](../crates/combat-core/src/skirmish/combat/doors.rs) owns door states and updates the surface graph's barriers with them. Movement, flight, cover and areas read that graph, so one revision changes them all. The version 1 snapshot stores only doors that differ from the captured map, at most 128. A [size test](../crates/server/src/combats.rs) keeps a fight at every limit inside the 64 KiB state budget. Restoring applies the doors before it checks where creatures stand. The DM projection writes the current states into its copy of the map document and lists locked doors separately. The [HTTP contract](M7_TERRAIN.md#what-the-api-returns) describes both.

### M7.3 broken objects and floors

The aggregate also owns [broken objects and collapsed squares](../crates/combat-core/src/skirmish/combat/breakage.rs). The version 1 snapshot stores up to 128 changed objects and 256 squares inside the same budget. Restoring replays them over the captured map and rejects a save that does not match the result. A creature may lack a floor only over a collapsed square. The DM projection removes what was lost from its copy of the map and lists it under `terrain`.

### M7.4 terrain controls

The [destruction panel](M7_TERRAIN.md#m74-destruction-controls) previews a selection against a single confirmed combat revision. The local preview never changes the map or movement graph. A newer revision discards the selection. Only the server can commit the collapse, decide which creatures lost support and accept their landings. Instanced marks and debris belong to the renderer and never intercept movement or targeting.

### M7.5 break triggers

[Support links](M7_TERRAIN.md#m75-linked-supports) are optional snapshot data. The aggregate validates all reserved squares together, including on restore. A direct break consumes its link and drops the reserved squares in the same mutation. No linked support may depend on reserved floor, so a collapse cannot fire another link. The server records a single outcome with the actual lost cells and newly unsupported IDs. A retry reads this outcome without evaluating the link again. Keep links and their consequences private when building multiplayer views.

## 10. Testing and deployment
The [M1 acceptance record](CURSOR_HANDOFF.md) separates browser, client state and Rust socket checks. CI runs the preview tests. The live browser suite requires a fresh API and `VTT_EXPECT_API=1`. Follow the [development plan](DEVELOPMENT_PLAN.md) for M2 map editing and later milestones.

Keep existing coverage for rejected moves, idempotency and rejoining. Add tests for weighted paths, blockers, footprints, height, persistence failure, role-filtered messages, asset access and UI accessibility. A successful walk must never cross a blocked edge or exceed its budget. Use deterministic injected RNG for dice tests.

Production later: HTTPS gateway, static web build, Rust service, PostgreSQL, asset storage. One instance with room affinity initially; if scaling horizontally, coordinate single writer ownership. Health/readiness, structured logs without secrets, DB backups, migration rollback plan. Target 40x40 and 30 combatants with 6 concurrent browsers; benchmark actual hardware, not promises.

### M8.4 local guest client

The [guest build](../apps/web/src/features/guests/main.tsx) has a separate HTML entry, JS and CSS. The guest listener serves only those files and named starter models. It accepts a room ID in the browser fragment and credentials in the join body, first socket frame or command authorization header. The guest validates each sparse update before constructing the Three.js scene. DM lobby polling runs independently on the editor origin and only advances the saved combat cache to newer revisions.
