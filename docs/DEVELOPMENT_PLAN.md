# Development plan — two developers

## Objective
First playable slice: two clients see and control a shared 3D grid through the authoritative Rust server. Final MVP: run one real five-player encounter, including a multi-height map, initiative, HP, status effects, targeting, dynamic doors/terrain and save/resume.

Schedule is a planning estimate: 16 weeks for two consistent part-time developers, with a 5–7 month public-polish horizon. Build rough art first. Developer A owns engine/backend; developer B owns web/rendering. Both approve network contracts, game rules and schema changes.

| Milestone | Weeks | Dependency | Exit gate |
| --- | --- | --- | --- |
| M0 Foundation | 1 | None | Both run local API and web; CI green |
| M1 Vertical slice | 2–3 | M0 | Two browsers see confirmed token movement |
| M2 Map editor | 4–5 | M1 | Create/save/load map with objects and stairs |
| M3 Profiles | 6 | M2 | Reusable player and monster profiles |
| M4 Movement | 7–8 | M2, M3 | Validated path, budget, elevation and footprint |
| M5 Combat | 9–10 | M3, M4 | Complete initiative/turns/HP encounter |
| M6 Targeting and effects | 11 | M5 | Range/AoE preview and configurable statuses |
| M7 Terrain | 12 | M4–M6 | Open/break terrain updates rules and views |
| M8 Multiplayer completion | 13–14 | M1, M5–M7 | Five players, permissions, reconnect/resume |
| M9 Playtest and polish | 15–16 | M8 | Run a complete live session and fix blockers |

## M0 — initial sprint (week 1)
| ID | Owner | Task | Acceptance |
| --- | --- | --- | --- |
| M0-01 | A+B | Init Git, agree branch/review process | README + docs tracked; no secrets |
| M0-02 | A | Cargo workspace: grid-engine, combat-core, protocol, server, persistence | cargo check/test pass |
| M0-03 | A | Axum health route and structured errors | /health returns expected JSON; test |
| M0-04 | A | Postgres compose + migration baseline | clean DB boots; migration reproducible |
| M0-05 | A | Versioned protocol and typed IDs | serialize roundtrip and fixture |
| M0-06 | B | Vite React TS + R3F/Drei | app builds and shows empty tactical scene |
| M0-07 | B | Feature folders, routing, UI theme | dashboard and battlefield routes |
| M0-08 | B | API health and WS dev adapter | handles offline/online state |
| M0-09 | A+B | CI and env example | fmt, lint, tests, build on PR |
| M0-10 | A+B | Confirm rule profile, camera units and asset license policy | DECISIONS.md updated |

**Do not start combat, auth provider integration or large asset creation during M0.**

## M1 — vertical slice (weeks 2–3)

**Complete.** See [project status](PROJECT_STATUS.md) for the completed M1 checks and the [Cursor handoff](CURSOR_HANDOFF.md) for the client acceptance record.

| ID | Owner | Deliverable | Evidence |
| --- | --- | --- | --- |
| M1-01 | Codex | Demo map, Rust room and generated contract | [PR #1](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/1) and real socket tests |
| M1-02 | Cursor | Local 3D preview, camera, picking, elevation and roster | [PR #2](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/2) and [PR #4](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/4) |
| M1-03 | Cursor | Render preview and server snapshots through one scene interface | [Scene tests](../apps/web/src/engine/sceneData.test.ts) and [preview tests](../apps/web/tests/workshop.spec.ts) |
| M1-04 | Cursor | Confirmed movement, errors, resync and reconnect | [Room state tests](../apps/web/src/stores/roomState.test.ts) and [socket tests](../crates/server/tests/m1_room.rs) |
| M1-05 | Both | Verify the complete slice | [Two browser contexts share a move and a new context rejoins](../apps/web/tests/live-room.spec.ts) |

The M1 gate covers two independent clients rendering the same server-provided 20×20 map, confirmed movement, rejection of stale and out-of-bounds requests, and convergence on rejoin. The browser test covers the visible workflow and the Rust tests verify command rejection and revisions. The demo accepts a destination click or Shift + arrow on the focused map. Dragging controls the camera. Keep the demo on loopback.

## M2 — map editor (weeks 4–5)

**Implemented through M2.6.** The [verification record](PROJECT_STATUS.md#m26--isolated-test-encounters) covers the release checks. M2.1–M2.3 established the template contract, library, floor editor and recovery. M2.4–M2.6 added multi-level objects, portable files and a read-only comparison against an independent encounter. Preserve all three routes for offline preview, live movement and Maps.

Follow the [M2 map editor specification](M2_MAP_EDITOR.md) and [adopted decisions](DECISIONS.md) for implementation phases and the Lantern Tavern acceptance scenario.

The exit check rebuilds a tavern with stairs, a balcony, walls, a door, furniture and two starts. Reopen the saved layout, restore an interrupted edit and verify that only an explicit save changes the server copy. A captured encounter must retain its original terrain after source changes and deletion.

## M3 — character templates (week 6)

**Implemented through M3.3.** [Character profiles](M3_PROFILES.md) support reusable definitions, portable JSON, revision-checked editing and a two-combatant HP exercise. Keep the M2 test viewer read-only.

| Step | Codex | Cursor | Evidence |
| --- | --- | --- | --- |
| M3.1 | Define typed Rust profile fields, bounds, ownership and sample data. Generate TypeScript. | Review the editor fields and empty, invalid and read-only states. Bind to the generated fixture once available. | Round trip one player and one enemy. Reject malformed fields and unsafe external references. |
| M3.2 | Add revision-checked storage and authorized create, read, update and delete. | Add the profile library, editor, validated import/export and conflict recovery. | Independent saved copies, stale save rejection and recovery after a failed import. |
| M3.3 | Instantiate two combatants from one immutable profile and test HP isolation. | Display both instances, their current HP and their profile of origin. | Damage one instance. Verify the other and the saved profile remain unchanged. |

Treat Aurora and Obsidian references as inert text. Keep credentials, current HP and encounter conditions out of portable profiles. Coordinate the schema and permission choices before implementing persistence.

Profiles need stable identity, ownership, typed abilities, resistances, speeds, token size and external reference fields. The web editor should include portrait or model selection and clear errors for malformed files. Verify that two enemies created from the same profile can take damage independently without changing the source.

## M4 — movement & elevation (weeks 7–8)

**M4 complete.** The skirmish screen combines saved maps and profiles with occupancy, walking, flight, teleport, forced movement and logged overrides. Keep the [walking exercise](M4_MOVEMENT.md#m42-walking-exercise) covered by the [web regression checks](CURSOR_HANDOFF.md#movement-regression-checks). Use [movement rules](GAME_RULES.md#grid-distance-and-movement) and the verified tavern layout. Keep the M1 demo protocol stable.

| Step | Codex | Cursor | Evidence |
| --- | --- | --- | --- |
| M4.1 | Build deterministic surface adjacency and footprint tests in grid-engine. Convert validated terrain outside the pure grid crate. | Review the floor selector and camera picking. Prepare overlay tests using approved fixtures. | Cardinal movement costs 5 feet. A wall or closed door blocks its edge. A void or stacked floor creates no implicit route. Stairs link their authored endpoints. |
| M4.2 | Add weighted path costs, reachable cells and authoritative budget checks. Apply ADR-011 and ADR-025 to the generated contract. | Render confirmed costs, reachable highlights and a ruler with keyboard feedback. | The server and overlay agree across rotated and stacked views. Invalid moves leave the remaining budget unchanged. |
| M4.3 | Combine terrain and combatant snapshots with occupancy, movement types and explicit overrides. | Show both balances, preview push, teleport and flight, animate accepted routes and recover after rejection. | Test split movement, a blocked push, a legal landing, wide footprints, the balcony route and a stale client. |

A: weighted graph/Dijkstra reachable area, A* or Dijkstra destination routing with admissible heuristic if used; edge blockers, difficult terrain, occupied footprints, stairs, configurable diagonal rules; validated action budget, teleport, forced movement, flight layer model.
B: reachable overlay, path ruler, target highlighting, elevation marker, path animation, floor selector and accessible action feedback.
Gate: movement budget correct after split moves; inaccessible path rejected, stairs work; large creature can't squeeze through blocked space; camera rotation doesn't change selection. DM override explicit and audited.

## M5 — initiative & combat (weeks 9–10)
**Complete.** The acceptance gate below passed with [M5.3d](PROJECT_STATUS.md#m53d--combat-controls-and-log).

1. **M5.1 — combat core (complete).** Manual initiative and stable ties, encounter phases, round advancement, independent movement refills, action, bonus action and reaction use.
2. **M5.2a — combat persistence (complete).** Capture saved terrain and profiles, save each revision and its audit event together, and recover combat after reconnecting to PostgreSQL. Test competing writes and rollback.
3. **M5.2b — combat API (complete).** Authorize local DM requests, expose creation, read and revision-checked commands, handle retries and generate the shared TypeScript contract. Test recovery across API restarts.
4. **M5.2c — combat UI (complete).** Add encounter setup, manual initiative, the initiative ribbon, turn controls and confirmed resource balances. Verify refresh and stale-tab recovery.

### M5.3 — combat resolution

[Local DM health controls](M5_COMBAT.md#hit-points) cover HP, typed damage and zero-HP decisions from M5.3c and M5.3d. [M5.3b](PROJECT_STATUS.md#m53b--damage-types-and-defeat) and [M5.3c](PROJECT_STATUS.md#m53c--dice-dm-edits-and-saved-combat) are merged on main. M5.3c adds rolls and HP corrections to the API. [M5.3d](PROJECT_STATUS.md#m53d--combat-controls-and-log) adds their controls and the combat log. All four steps are merged. Follow the [game rules](GAME_RULES.md) and keep [saved M5.2 fights](M5_COMBAT.md) playable throughout.

| Step | Owner | Work | Acceptance checks |
| --- | --- | --- | --- |
| M5.3a — HP, damage and healing (complete) | Codex | Track current and temporary HP by combatant ID. Spend temporary HP first. Let the DM replace temporary HP without stacking it. | Damage one of two creatures from the same profile. Verify the other creature and the profile stay unchanged. Test overflow damage, zero HP and healing up to maximum HP without restoring temporary HP. |
| M5.3b — damage types and defeat (complete) | Codex | Resolve resistance, vulnerability and immunity once per damage type before applying damage. Flag creatures at zero HP for DM adjudication. | Test mixed damage types, rounding down and immunity. Verify a defeated token stays on the map and death saves remain manual. |
| M5.3c — dice, DM edits and saved combat (complete) | Codex | Inject server dice rolls into the rules. Require a reason for DM overrides. Add roll results to the revision-checked API, preserve both damage paths, persist each change with its audit event and regenerate the TypeScript contract. | Use fixed rolls in tests. Reopen a pre-M5.3 fight, save changes and restart the API. Verify retries never reroll or apply damage twice. Reject stale and unauthorized writes without changing state. |
| M5.3d — combat controls and log (complete) | Cursor | Extend the health inspector with dice results, a combat log and DM overrides. Keep turn controls accessible, including skip and end turn. | Verify keyboard operation, server-confirmed values and recovery after refresh or a stale response. Run the two-round browser scenario below. |

**M5 acceptance gate.** Run two rounds in the Combat screen with an out-of-turn reaction, damage, healing, defeat and a logged DM edit. Reopen the fight and verify that every accepted transition persisted. Confirm an unauthorized command leaves the fight unchanged.

## M6 — targeting & effects (week 11)
Let the DM measure, preview an area, confirm its targets and track conditions that expire on time. Keep [saved M5 fights](M5_COMBAT.md) playable. Follow ADR-030 to ADR-035 in the [decision log](DECISIONS.md).

| Step | Owner | Work | Acceptance checks |
| --- | --- | --- | --- |
| M6.1 — range and sight (complete) | Codex | Pure distance, line-of-sight and suggested cover functions in `grid-engine`. Walls and closed doors block sight. Open doors and broken walls do not. | Large creatures, stacked floors, corners, open and closed doors. Same result in both directions. |
| M6.2 — areas and targeting API (complete) | Codex, after M6.1 | Sphere, cone, line and cube. A read-only preview for the local DM returns cells, distances and suggested targets without changing the combat revision. Check the one range stored per ability. Regenerate TypeScript. | Fixed shapes across two elevations, exact boundaries, all rotations, oversized input and unauthorized requests. |
| [M6.3 — targeting UI](M6_TARGETING.md#m63-ruler-and-areas) (complete) | Codex, after M6.2 | Ruler, 3D area overlay, rotation and an editable target list that feeds the existing damage controls. | The overlay matches the server's cells. It works by keyboard and never marks targets by color alone. |
| [M6.4 — conditions and durations](M6_TARGETING.md#m64-saved-conditions) (complete) | Codex, after M6.2 | Stable condition IDs, source, target, expiry boundary and concentration links, saved with each combat revision and logged. | Expires on the right creature's turn, including skips and round wrap. Retries never apply twice. Ending concentration clears linked effects. A pre-M6 fight reopens after an API restart. |
| [M6.5 — conditions UI](M6_TARGETING.md#m65-running-conditions) (complete) | Codex, after M6.4 | Badges, effect dialog, manual edit and removal, log entries. | Keyboard use, refresh and stale-tab recovery. |

- Saved combat state rejects unknown fields and is capped at 64 KB. Give new fields defaults and limit the number of effects.
- The [saved-fight browser test](../apps/web/tests/targeting.spec.ts) covers the M6 gate across elevations and a stale condition submission.
- Out of scope: player-specific visibility (M8), changing doors or terrain during a fight (M7), automatic saving throws, separate long range, cylinders and a spell database.

Gate: a 3D area preview highlights eligible visible targets using one documented geometric rule; durations expire at documented boundary; concentration removal clears linked effects. Unknown rules remain manual. In one saved fight, preview an area across two elevations, confirm targets, apply damage, watch a condition expire, end concentration, then reload with everything intact.

## M7 — interactive terrain (week 12)

**Complete.** See the [verification record](PROJECT_STATUS.md#m75--linked-supports).

Let creatures open doors and the DM break terrain during a saved fight. Movement, sight and the 3D view change together, survive a reload and never alter the reusable map.

### M7 table rules

- **Doors on a creature's turn.** The current creature, player or enemy, can open or close a door bordering its space. This is a free object interaction, once per turn, and costs no movement. A creature can walk up, open the door and keep walking.
- **Second door in one turn.** Costs the action.
- **DM override.** The DM can open, close, lock or unlock any door at any time during active play, at no cost. Creatures cannot open a locked door.
- **Closing on a creature.** Rejected if a large creature stands across the doorway.
- **Breaking.** Doors, walls and crates have HP only when the DM sets it. Reaching 0 HP breaks them. The DM can also break one directly.
- **Collapsing floors.** The DM picks the squares. Attached doors, walls and props go too. Stair and ramp landings are refused.
- **Falling.** Creatures left without a floor are flagged. The DM chooses where each one lands and any damage.

### M7 steps

| Step | Owner | Work | Acceptance checks |
| --- | --- | --- | --- |
| [M7.1 — doors in a saved fight](M7_TERRAIN.md#m71-doors-in-a-saved-fight) (complete) | Codex | Save terrain changes beside the captured map and rebuild movement and sight from both. Add the creature's door interaction, DM override commands and log entries. Save the used interaction and refresh it when that creature's next turn starts. Regenerate TypeScript. | Walk, open and keep walking on one movement budget. Out of reach, out of turn, locked and second use. Crossing and sight change in the same revision. Retries apply once and stale edits fail. State survives a restart, the source map is unchanged and pre-M7 fights reopen. |
| [M7.2 — door controls](M7_TERRAIN.md#m72-door-controls) (complete) | Claude Code, after M7.1 | Select a door by pointer or keyboard, read its state as text and see changes in the log. Show whether the free interaction is available. Keep the DM override separate. | Routes and targeting previews refresh. Stale tabs recover. Works at phone width. |
| [M7.3 — breakable objects and floors](M7_TERRAIN.md#m73-breakable-objects-and-floors) (complete) | Claude Code, after M7.1 | Object HP, broken doors, walls and crates, collapsed squares and a command to resolve each unsupported creature. | A collapse under creatures of several sizes, stacked floors and a restart before anyone is resolved. |
| [M7.4 — destruction controls](M7_TERRAIN.md#m74-destruction-controls) (complete) | Cursor, after M7.3 | Object panel, collapse preview with confirmation, broken visuals and falling prompts. Placeholder art where no model exists. | Keyboard use, refresh and stale-tab recovery. State is never shown by color alone. |
| [M7.5 — simple triggers](M7_TERRAIN.md#m75-linked-supports) (complete) | Codex, then Cursor, after M7.4 | A direct break drops chosen floor squares. Linked supports cannot depend on those squares. | Chain length is limited and loops are rejected. |

- A saved fight can reopen with pending falls over collapsed squares. Linked supports preserve this behavior.
- The map format has no locked or broken door, and floor squares have no IDs. Keep these states in the fight, not the map format.
- Saved combat state is capped at 64 KB. Store only differences, with defaults and a limit on their number.
- The combat API projects current door states, surviving objects and floors from the captured map. The separate terrain field records the losses.
- Out of scope: players using doors from their own screens (deferred past the M8 gate by ADR-044; the DM does it for them under the M7.1 rule), hidden traps (M8), physics, automatic fall damage, lockpicking checks and editing the map layout during a fight.

Gate: opening a door enables crossing and visibility; breaking bridge removes surfaces, updates paths, flags unsupported occupants for DM resolution. Save/resume preserves damaged state. In one saved fight, a creature walks to a door, opens it for free and walks through on the same turn. Collapse a bridge under a creature, resolve its fall, then restart and reload with everything intact and the original map unchanged.

## M8 — complete multiplayer (weeks 13–14)

[M8.1 — permission and projection foundation](M8_MULTIPLAYER.md#m81--roles-ownership-and-visibility) is implemented. The user chose expiring room invitations with no external account for the prototype. [M8.2 guest API](M8_MULTIPLAYER.md#m82--guest-api) is implemented for loopback. [M8.3 guest synchronization](M8_MULTIPLAYER.md#m83--live-snapshots-and-player-turns) supports spends and end-turn requests. [M8.4 lobby and guest views](M8_MULTIPLAYER.md#m84--local-lobby-and-guest-table) are implemented. [One DM and five players passed local browser acceptance](M8_MULTIPLAYER.md#five-player-acceptance). Continue with M9. Movement and doors stay with the DM for this gate ([ADR-044](DECISIONS.md)). Follow the [remaining M8 sequence](M8_MULTIPLAYER.md#remaining-m8-sequence). Keep the local DM workflow and live movement demo independently runnable. Destruction animation is deferred.

A: production auth choice, invite/membership, scoped permissions, snapshot/revision/idempotency recovery, role-specific history/asset access; WebSocket origin and size/rate limits. Integration/security tests.
B: lobby and invite UX, player and DM layouts, party visibility, manual fog reveal, spectator display, reconnection and error handling.
Gate: 1 DM + 5 players access same room; no hidden enemies/traps/statistics in player snapshots, events, logs, errors or asset URLs. Reconnect after interrupted action and continue. Audit permissions on every command.

## M9 — QA and playtest (weeks 15–16)

The [playable fixture and restore drill](M9_PLAYTEST.md) are ready. [Local QA results](PROJECT_STATUS.md#m9--local-qa-and-playtest-preparation) cover automated runs. The representative-device human playtest remains open.

A: profile server, review invariants; fix race/DB/recovery issues; backup/restore and release checklist.
B: profile frame rate and GPU resources, accessible controls, browser compatibility, model and texture optimization, Playwright workflows.
Gate: run a complete real encounter on representative devices and record usability findings. Fix critical data loss, permission leaks, crashes and desync before considering public use.

## Test encounter: ruined waystation (original demo)
A 20x20 original gothic battlefield with 5 PCs, 4 enemies, 2 elevations, a locked door, hidden pressure plate, difficult rubble, bridge and ranged enemy. Test initiative, split movement, attack distance, spell preview and saves, effect expiry, door opening, bridge collapse, hidden token reveal, reconnect, and saved encounter restore. Do not reuse published adventure maps or text without permission.

## MVP cut line
Must: map CRUD, editable terrain, reusable profiles, movement/budget/elevation, initiative, HP, basic conditions, distance/area previews, simple interactive state, DM/player roles, reconnect and persistence.
Should if time: richer visibility, configurable diagonal metrics, undo of most recent safe action, spectator mode, import/export and custom effect builder.
Later: multi-story cutaway polish, browser WASM preview, complete character sheet importing, dynamic fire propagation, user model upload moderation, community maps, procedural map generator, cinematic camera.
Not planned: full tabletop rules automation, leveling, inventory economy, campaign wiki, physics-first destruction, voice/video.

## Definition of Done
- Reviewed acceptance criteria and relevant docs.
- Implementation and schema/protocol consistency reviewed by other developer.
- Unit + integration checks for normal and negative cases; E2E for user workflow if relevant.
- No hidden-data leak, permissions bypass or credentials in repository.
- CI passing (or blockers explicitly recorded); no generated file hand edits.
- Docs and decisions updated; visual screenshot/asset proof when appropriate.
- One scoped Git commit/PR; merge only after review.
