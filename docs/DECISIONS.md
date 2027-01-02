# Decisions and ADR log

Adopted decisions guide implementation. Prototype decisions apply only to the named milestone. See [project status](PROJECT_STATUS.md) for shipped features.

| ID | Decision | Status | Why |
|---|---|---|---|
| ADR-001 | Browser-first; React + Three.js/R3F for visualization | Adopted | Familiar frontend and easy player access |
| ADR-002 | Rust + Axum/Tokio authoritative server | Adopted | Typed, testable rules and synchronized sessions |
| ADR-003 | Cargo workspace and TypeScript web app | Adopted | Clear dependency direction |
| ADR-004 | PostgreSQL + SQLx; snapshot + audit events | Adopted | Durable state without full event sourcing |
| ADR-005 | Orthographic camera; 1 grid cell = 5 ft | Adopted | Tactical readability |
| ADR-006 | Discrete surface graph with overlapping levels | Adopted | Supports stairs, bridges, balconies |
| ADR-007 | DM-controlled semi-automation | Adopted | Table adjudication and homebrew remain possible |
| ADR-008 | External Aurora/Obsidian references, no assumed API | Adopted | Avoids unnecessary character/lore scope |
| ADR-009 | Logical object state changes, no rigid-body destruction | Adopted | Deterministic combat |
| ADR-010 | MVP is 2014/2024-neutral; choose edition/profile before automation | Pending | Rule differences must be explicit |
| ADR-011 | M4 horizontal diagonals cost 5 ft and require both routes around the corner clear | Adopted | Table preference confirmed 2026-12-30. Check the entire token footprint. |
| ADR-012 | DM-created rooms with expiring player/spectator invitations, no external account for prototype | Prototype | User choice 2027-01-01. Production DM identity and deployment remain open; see M8_MULTIPLAYER.md. Never ship anonymous write access. |
| ADR-013 | Hosting, database backups and asset storage provider | Pending | Cost and region unknown |
| ADR-014 | Asset palette and target model budget | Proposed | Validate with a sample scene |
| ADR-015 | Public release/licensing and SRD content | Pending | Audit relevant licenses before distribution |
| ADR-016 | M1 uses a flat square grid, 5 feet per cell and one cardinal step per command | Prototype | Test synchronization before introducing edition rules, diagonals and budgets |
| ADR-017 | Generate shared TypeScript declarations from Rust with ts-rs and export the public snapshot from the server | Prototype | Give the renderer a typed contract and test for drift |
| ADR-018 | M1 uses one ephemeral localhost room with a shared Scout and public sample data | Prototype | Exercise simultaneous clients without making a production identity decision |
| ADR-019 | M2 D1 · Default 20×20, fixed rectangular boards up to 40×40, levels −4 to +8 (−20 to +40 ft), holes and stacked floors | Adopted | Bound validation and undo while supporting basements and balconies. |
| ADR-020 | M2 D2 · Straight bidirectional stairs and ramps rise one tick over one square between two landings | Adopted | Match the starter stairs and keep connections explicit. |
| ADR-021 | M2 D3 · Snap to grid cells and edges, rotate in 90° steps and validate catalog footprints | Adopted | Preserve usable floor space and predictable placement. |
| ADR-022 | M2 D4 · One explicitly enabled, loopback-only DM library backed by PostgreSQL | Adopted | Support local authoring while keeping editor access separate from the shared demo. |
| ADR-023 | M2 D5 · Manual Save and Save As with revision checks, automatic browser-local draft recovery and session undo | Adopted | Recover interrupted work without silently overwriting saved templates. |
| ADR-024 | M2 D6 · Create independent in-memory encounter copies from saved map revisions | Adopted | Prove terrain isolation before durable encounter storage. |
| ADR-025 | Stairs and ramps cost 5 ft per horizontal square traveled in either direction | Adopted | Table preference confirmed 2026-12-30. Each current flight spans two squares, so charge 10 ft without a vertical surcharge. |
| ADR-026 | Creatures may pass through an ally’s space but never end a move in an occupied space. Enemies block entry | Adopted | Table preference confirmed 2026-12-30. Check the entire token footprint. Enemies count as blockers for ADR-011 corners, and allied spaces add no cost. Both sides follow the same rule. |
| ADR-027 | A DM override is a separate command with a required reason and a permanent log entry. It ignores reach and cost, but not floor support or occupied spaces | Adopted | Keep exceptions explicit. Range, routes and occupancy assume a supported, unshared space. Flight and shared spaces need their own rules. The log is in memory until M5. |
| ADR-028 | A push stops at the last clear square. Walking and flight each have their own allowance. | Adopted | Table preferences confirmed 2026-12-31. A blocked first step leaves state unchanged. Switching modes preserves both balances. |
| ADR-029 | The local DM supplies teleport range and adjudicates visibility. Flight can cross gaps and must land on free floor. | Prototype | Use the largest coordinate change for teleport distance. Separate vertical and horizontal flight steps and check collisions on each layer. Revisit when targeting, visibility and hovering are supported. |
| ADR-030 | Combat distance is the largest coordinate change, including height, times 5 ft between the nearest cells of two footprints | Adopted | Table preference confirmed 2026-12-31. Matches 5 ft diagonals (ADR-011) and teleport range (ADR-029). |
| ADR-031 | An area affects a cell when the cell's center is inside the shape, and a creature when any of its cells is affected | Adopted | Table preference confirmed 2026-12-31. One rule for the server and preview. The DM can correct targets. |
| ADR-032 | Cover is a suggestion. The DM confirms its effect | Adopted | Table preference confirmed 2026-12-31. Applies no modifier until a rules profile is chosen. |
| ADR-033 | Automate condition expiry, concentration links and zero speed for grappled and stunned. Show other conditions as reminders | Adopted | Table preference confirmed 2026-12-31. Other effects depend on the edition choice in ADR-010. |
| ADR-034 | Walls, closed doors and floors shelter cells from an area unless a clear line runs from the center of its origin cell | Adopted | Table preference confirmed 2026-12-31. The DM can still add targets by hand. |
| ADR-035 | Cones and lines point in eight directions, 45° apart. Cubes stay aligned to the grid | Adopted | Table preference confirmed 2026-12-31. Suits the grid and keyboard rotation. |
| ADR-036 | The current creature can open or close one bordering door per turn as a free object interaction, without spending movement. Another one costs its action | Adopted | Table preference confirmed 2026-12-31. Applies to players and enemies. Player screens reuse the rule once ADR-044 is revisited. |
| ADR-037 | The DM can open, close, lock or unlock any door during active play at no cost. Creatures cannot open a locked door | Adopted | Table preference confirmed 2026-12-31. Keeps rulings separate from a creature's own turn. |
| ADR-038 | A door cannot close while a creature stands across the doorway | Adopted | Table preference confirmed 2026-12-31. Only creatures wider than one square can stand there. |
| ADR-039 | Doors, walls and crates have HP only when the DM sets it. They break at 0 HP or by DM ruling | Adopted | Table preference confirmed 2026-12-31. Built in M7.3. |
| ADR-040 | The DM picks the squares of a collapsing floor. Attached doors, walls and props go too. Stair and ramp landings are refused | Adopted | Table preference confirmed 2026-12-31. Built in M7.3. |
| ADR-041 | Creatures left without a floor are flagged. The DM chooses where they land and any damage | Adopted | Table preference confirmed 2026-12-31. Built in M7.3. Nothing is automatic. |
| ADR-042 | A direct break can drop a [linked set of floor squares](M7_TERRAIN.md#m75-linked-supports) in one revision | Prototype | One automatic step. Reject links that could drop another linked support. Eight links and 64 squares total share the existing snapshot budget. Review limits after playtesting. |
| ADR-043 | Explicit per-member reveal and exclusive PC assignment; audience uses a sparse allowlisted projection | Prototype | M8.1 fail-closed default. Exposed since M8.2 only through the opt-in loopback guest API. Public board dimensions, phase, round and revealed token labels; exact resources for owned visible PCs only. No global revision in audience JSON. Review before public deployment. |
| ADR-044 | Players spend resources and end turns from their own screens. The DM handles their movement and doors through the M8 gate | Prototype | Confirmed 2027-01-02. A refused or rerouted move could reveal a hidden blocker or lock. Design a visible-only route policy before opening these to players. |

The [M2 specification](M2_MAP_EDITOR.md#approved-decisions) defines the scope and acceptance checks for ADR-019–024. The [draft recovery requirements](M2_MAP_EDITOR.md#automatic-draft-recovery) apply to new, imported and previously saved maps.

## ADR template
- Date / decision owner
- Context and options
- Decision and rationale
- Consequences, compatibility and rollout
- Verification and review date
