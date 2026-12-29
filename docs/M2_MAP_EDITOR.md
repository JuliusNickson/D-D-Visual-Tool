# M2 map editor specification

**M2.6 adds isolated test encounters.** In [Maps](http://127.0.0.1:5173/maps), create a local draft or copy Lantern Tavern. The [editing guide](../README.md#edit-a-floor) covers level selection, placement, recovery and export. [Enable the library](../README.md#local-dm-library) for PostgreSQL saves. Use [Import JSON](../README.md#exchange-a-map) to preview a file and start a separate draft. Follow the [comparison walkthrough](../README.md#compare-a-test-encounter) to verify an independent copy.

## The experience

A DM creates a small tavern, draws a room, replaces one wall with a door, adds a balcony above an occupied floor and connects it with stairs. They place furniture and starting positions, save, close the browser and reopen the map. They create a test encounter from that saved version. Moving a wall in the template leaves the test encounter unchanged.

Keep [M1](M1_BACKEND.md) intact. The offline preview at `/battlefield` and shared room at `/battlefield/live` remain separate from the editor. M2 does not add multiplayer editing, playable combat on saved maps, pathfinding, triggered terrain, user model uploads or public sharing.

## Approved decisions

The [architecture](ARCHITECTURE.md), [game rules](GAME_RULES.md) and [asset standards](ASSET_STANDARDS.md) already establish Rust authority, overlapping surfaces, five-foot cells and height ticks, quarter-turn placement and independent encounter copies. [ADR-019 through ADR-024](DECISIONS.md) record the M2 choices below. Review the [library contract](#saving-loading-and-portability), migration and session checks together before merge.

| Decision | Adopted for M2 | Consequences |
| --- | --- | --- |
| D1. Board size and elevation | Default 20×20. Allow rectangular boards up to 40×40 and levels −4 through +8. Allow holes and stacked floors. | Fixed dimensions after creation simplify bounds and undo. A resize tool needs a policy for clipped objects. |
| D2. Stairs and ramps | Straight, bidirectional, one-tick rise with a lower landing, one sloped square and an upper landing. | Fits the starter stair model. Long slopes and turns need multiple connections. |
| D3. Object placement | Snap to cells and edges with 90° rotations. Place walls and doors on edges. Use catalog footprints for blocking props. Allow one prop per occupied square at each elevation. | Predictable collision and rotation, less freedom for decorative clutter. |
| D4. Who can save | One local DM library backed by PostgreSQL, explicitly enabled for development. Keep editor data off both demo sockets. | Supports single-machine authoring. Shared libraries would bring ownership, authentication and access control forward from M8. |
| D5. Saving and recovery | Explicit Save and Save As, automatic local draft recovery, JSON export and session undo. Detect stale writes. | A recovered draft stays unsaved until the DM saves it. Recovery is limited to the same browser profile and origin. |
| D6. Encounter proof | A local, read-only test encounter created from a saved map revision and held in server memory. | Proves isolation in M2. Surviving a server restart would require encounter persistence earlier than planned. |

## Editor workflow

**Library.** Add a Maps entry at `/maps` with New, Open, Duplicate, Import, Export and Delete. Show name, dimensions, last edit and revision. Confirm deletion by name. New opens `/maps/new` with blank or stone-filled ground. A saved map opens at `/maps/{id}/edit`. Require a name on save. Show a clear storage message when the service is unavailable. Keep local editing and file export available.

**Workspace.** Use the existing orthographic camera, instancing and picking. Keep the canvas central, with a left tool palette and searchable asset gallery, a right selection inspector and a top bar for name, level, undo, redo, validation and save. Collapse panels into drawers on narrow screens. Always show the active tool, logical cursor coordinates, elevation in ticks and feet, and saved or unsaved state.

| Tool | Behavior |
| --- | --- |
| Select | Pick the active surface, edge, object or spawn. Show its properties and allow move, rotate or delete where applicable. Drag empty space to pan in navigation mode. |
| Paint / Fill / Erase | Paint one cell or a continuous stroke on the active level. Fill the four-connected region of matching floor type or empty cells inside the board. Stop at edge barriers. Show affected cells before a fill. |
| Levels | Switch the active elevation, hide higher levels and dim lower ones. Offer active-level-only and all-level review. Pick only the active level while editing. Use its logical grid plane to place a missing floor. |
| Wall / Door | Snap to the nearest edge. Show the facing and resulting barrier. Replacing a wall with a door requires an explicit Replace action. |
| Stairs / Ramp | Select the lower landing and direction. Preview the run, destination and elevation. Explain missing landings or conflicts before committing. |
| Prop / Spawn | Show a ghost, footprint, facing and validity message. Choose a prop from the catalog or place a labeled start marker. |

**Editing safety.** An entire stroke, fill, replacement or placement is one undoable operation. A new edit clears redo. Keep the last 100 operations per open document. Before erasing support, list affected edges, props, connections and spawns. Cancel by default or remove them together in one undoable edit. Never silently move items to another level. Invalid placements leave the draft intact. Warn before discarding dirty changes. Saving establishes a clean checkpoint. Undoing away from it marks the draft dirty again.

**Controls.** In paint mode left-drag paints and Space + drag pans. Preserve right-drag orbit, wheel zoom, Q/E camera turns, T pitch and R camera reset. Provide a focusable grid cursor with arrow keys, Enter to place or select, Escape to cancel, bracket keys for level, a Rotate object button and keyboard shortcut F. Support Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z and Ctrl/Cmd+S. Ignore editor shortcuts in text fields. Offer visible button equivalents, focus indicators, text errors with jump-to-cell actions, non-color cues and reduced motion.

## Template format v1

[Rust template types](../crates/protocol/src/template/mod.rs) are separate from the flat M1 `MapView`. Use `protocol::template::parse_template` for saved document bytes. It returns a normalized document with connectivity warnings or the first typed issue. The editor accepts incomplete local drafts separately. The library bounds incoming bodies at 2 MiB before parsing.

The [fixture builder](../crates/protocol/src/template/tavern.rs) assigns fixed item IDs and passes the document through the JSON parser before exporting the typed example. Regenerate both [protocol.ts](../shared/protocol.ts) and [lantern-tavern.ts](../shared/lantern-tavern.ts) from the root with `cargo run --locked -p protocol --bin export-contract`. Run `cargo test --locked -p protocol` to check the generated files and the example below. The [renderer](../apps/web/src/engine/templateScene.ts) consumes only the trusted bundled fixture. It does not validate external files.

The initial prop catalog uses `dungeon_crate` and `table_placeholder`. The [browser test](../apps/web/tests/template.spec.ts) selects stacked floors and checks that the view stays out of the live room.

The portable file contains exactly `schemaVersion`, `name` and `mapData`. The following small example shows an upper landing above a second ground surface. The step occupies the gap at `(1, 1)`.

```json
{
  "schemaVersion": 1,
  "name": "Landing study",
  "mapData": {
    "width": 3,
    "height": 3,
    "surfaces": [
      {"x": 1, "y": 0, "z": 0, "assetId": "dungeon_floor_stone"},
      {"x": 1, "y": 2, "z": 0, "assetId": "dungeon_floor_stone"},
      {"x": 1, "y": 2, "z": 1, "assetId": "dungeon_floor_stone"}
    ],
    "edges": [
      {"id": "10000000-0000-4000-8000-000000000001", "at": {"x": 1, "y": 0, "z": 0}, "side": "positiveX", "kind": "door", "state": "closed"}
    ],
    "connections": [
      {"id": "10000000-0000-4000-8000-000000000002", "kind": "stairs", "lower": {"x": 1, "y": 0, "z": 0}, "upper": {"x": 1, "y": 2, "z": 1}}
    ],
    "props": [],
    "spawns": [
      {"id": "10000000-0000-4000-8000-000000000003", "at": {"x": 1, "y": 0, "z": 0}, "label": "Entry", "facing": 0}
    ]
  }
}
```

### Validation and placement

- **Bounds.** Require integers, width and height 1–40, `0 ≤ x < width`, `0 ≤ y < height`, `−4 ≤ z ≤ 8`. Trim names to 1–120 characters and labels to 1–60. Reject control characters. Bound the decoded JSON body to 2 MiB before parsing. Initially cap surfaces at 8,192, edges at 4,096, connections at 512, props at 1,024 and spawns at 128. Enforce both count and byte limits. Profile before raising limits.
- **Identity.** Address each surface by its unique `(x,y,z)`. Equal x and y at different heights are valid. Missing surfaces are void. Require all five arrays, including empty ones. Give every other item a stable UUID unique across the document. Keep IDs on edit and round trip. Scope item IDs to their template or encounter copy.
- **Floors.** Start with `dungeon_floor_stone`. Allow blank drafts. Require at least one floor on save. Adjacent floors at the same height are potential neighbors. Never infer vertical travel from stacked geometry. Warn about isolated platforms, missing spawns and disconnected starts. A sealed room can be intentional. M4 owns final reachability and movement costs.
- **Edges.** Use `at` on an existing surface and one of `positiveX`, `negativeX`, `positiveY`, `negativeY`. Normalize to the unordered pair of grid vertices at z for uniqueness. Opposite sides of a shared boundary identify the same slot. Preserve the authored side for facing. Permit perimeter edges. Walls accept intact or broken, doors closed or open. Intact walls and closed doors block crossing. Store initial state only. M7 owns combat interactions.
- **Connections.** Require two existing landings. For cardinal unit vector d, upper is lower plus two horizontal steps along d and one tick up. Reserve the intermediate square at both elevations for the slope. Reject a floor or another reservation there, duplicate links, blocking props on landings and edge objects across either entrance. No diagonal, zero-rise, missing or out-of-bounds endpoint. Render `dungeon_stairs_up` from the lower center facing d. Use a labeled wedge placeholder for ramps.
- **Props.** Store `id`, `at`, `assetId` and `facing`. Facing 0–3 rotates from logical +Y toward +X, −Y and −X. Anchor at the minimum x and y of the rotated footprint. Swap width and depth on odd turns and render at the footprint center. Require support at one elevation under every square. Reject overlap, crossing an internal wall or door, and intersection with a spawn or slope. Start with two blocking props, a 1×1 crate and a 2×1 table placeholder. The server catalog defines both footprints and blocking rules. No table or ramp GLB ships in the current kit.
- **Spawns.** Store `id`, `at`, `label` and `facing`. One per unobstructed surface. These are placement markers without character, ownership or hidden encounter data.
- **Catalog.** Rust validates allowed IDs, placement category, footprint and blocking. Edge state and connection kind resolve to approved variants. Never accept external URLs, arbitrary file paths, executable content or collision overrides. Use the [asset pivots](ASSET_STANDARDS.md) and [coordinate mapping](../apps/web/src/engine/coordinates.ts). M2 validates logical occupancy only. Physical headroom and creature clearance remain open for M4.

## Saving, loading and portability

**Persistence.** Reuse [map_templates](../migrations/0001_map_templates.sql). The [additive migration](../migrations/0002_map_revision.sql) gives existing and new rows a positive `revision` starting at 1. Map `mapData` to JSONB, `schemaVersion` to the existing schema column and `name` to its own column. Server-managed UUID, timestamps and revision stay outside the file. A schema version describes format. A revision identifies a particular saved edit. Reject unsupported rows without overwriting or silently converting them.

**Access.** Only `VTT_LOCAL_EDITOR=1` mounts the loopback development library. On startup the API generates a random process-scoped capability. Maps requests it through `POST /api/v1/editor-session` with no credentials. After the same-origin checks below the API returns a non-cacheable plain UUID. The client holds it in memory and uses it as a bearer credential only for same-origin library operations. Restarting the API invalidates previous credentials. Reload Maps to reconnect. Neither M1 socket grants a session.

Anyone using the enabled preview has full DM library access. The browser checks guard against other web origins. Local processes can supply their own headers, so use only a trusted, single-user machine without tunnels or remote proxies. Public or multi-user deployment requires ownership and authentication.

The API requires the exact proxy Host `127.0.0.1:<VTT_EDITOR_PORT>` (default 5173), matching HTTP Origin on writes and on reads when present, same-origin Fetch Metadata on every request, and the session credential on every template request. GET may omit Origin. Reject duplicate credentials and invalid access before reading bodies or querying storage. Responses are marked `no-store`. Writes with documents require JSON. SQL uses bound values. Both M1 sockets remain separate.

**Contract.** All seven routes below use the same local DM session checks. Generated [response types](../shared/protocol.ts) come from [Rust](../crates/protocol/src/template/library.rs). Template POST and PUT take a portable document directly. A saved response wraps `document` with `id`, `revision`, `createdAt` and `updatedAt` in UTC. Lists return `items` ordered by UUID with a nullable `nextCursor` for the next `?cursor=` request. Unreadable legacy dimensions can be null. A locked row is checked for compatibility and matching revision before mutation.

| HTTP operation | Semantics |
| --- | --- |
| `GET /api/v1/map-templates` | Return summaries only, up to 50 per page with an opaque continuation cursor. |
| `POST /api/v1/map-templates` | Accept a validated portable document. Return 201 with the saved document, ID, timestamps and revision 1. Duplicate and Save As use this path with a new name and fresh template ID. |
| `GET /api/v1/map-templates/{id}` | Return one complete saved document and server metadata. |
| `PUT /api/v1/map-templates/{id}` | Require the same `If-Match` header as DELETE. Replace the document atomically. Increment revision and update the timestamp only on success. |
| `DELETE /api/v1/map-templates/{id}` | Require the saved revision via `If-Match` using the quoted revision ETag returned by reads and writes. Return 204 on success. |
| `POST /api/v1/map-templates/{id}/test-encounters` | Accept `expectedRevision`. Copy the validated saved terrain into a new, session-scoped test encounter and return its ID and source revision. |
| `GET /api/v1/test-encounters/{id}` | Return the authorized read-only copy for comparison. Keep at most one per editor session. Expire on session end or server restart. |

Creation accepts only `{"expectedRevision": 2}` with a positive integer revision. The 201 response is an `EncounterSource` containing `id`, `templateId` and `sourceRevision`. GET returns `{ source, document }`. The viewer at `/maps/test/{id}` compares that document with a separate read of the source. A replaced or expired ID returns 404. Creation requires storage, but reading a captured map does not.

**Failures.** Return typed errors with a stable code, readable message and bounded field issues containing a document path and optional cell. Use 400 for malformed input, 405 for unsupported methods, 413 for size, 415 for non-JSON documents, 422 for invalid content or unsupported schema, 404 for missing or inaccessible resources and 503 for unavailable storage. Use 409 for a stale expected revision and 412 for a stale update or delete. Return 428 for a missing If-Match header. Compare and write in one transaction. Keep the draft after failure. Offer reload with confirmation or Save As after a conflict. Never retry a stale write automatically.

### Automatic draft recovery

M2.3 stores version 1 records in the `drafts` object store of `vtt-map-recovery` on this origin. It coalesces changes for 120 ms, attempts to flush on navigation, and marks local success only after transaction completion. Each editing session uses a fresh UUID. Restoration replaces the source record only in the transaction that writes the new copy, with a sequence check. Conditional saves pause editing while awaiting a response. Reload checks the original on the server before replacing local work. See [editor controls](../README.md#edit-a-floor).

Save a local recovery copy after each completed edit, including undo and redo. Coalesce rapid edits and show “Draft saved locally” only when the latest write succeeds. Keep the unsaved indicator until an explicit server save succeeds. Closing the page can lose edits made after the last completed local write.

- Use browser-local storage such as IndexedDB. Keep independent draft IDs for new maps, imported copies and concurrent tabs. Store the document, template ID and base revision if present, draft format version, edit sequence and timestamp. Exclude credentials, session tokens, encounter data and undo history.
- On returning to Maps, offer **Restore**, **Keep for later** and **Discard** with the map name and last local write time. Confirm discard. Validate shape, size and version before loading. Allow unfinished work such as an empty board. Never apply an unreadable draft over the current document.
- Restore into a dirty editor without writing to PostgreSQL. Check the saved revision before updating. If it changed or the template was deleted, preserve the draft and offer Save As. If offline, defer the comparison until the service returns.
- On successful save or confirmed discard, clear only the matching draft through that edit sequence. A delayed response must preserve newer edits and other tabs’ drafts. Cancel obsolete queued writes so a discarded draft cannot reappear.
- If local storage fails, keep editing available, warn that recovery is unavailable and offer manual save or export for valid maps. Clearing browser data removes local drafts.

**Import/export.** Validate shape, counts, ID uniqueness, asset references and geometry in that order. Reject unknown fields and versions. Preview issues before replacing any draft. Import always opens an unsaved copy. Export the current valid draft as UTF-8 JSON with surfaces sorted by z, y, x and other arrays by ID. Exclude server metadata, camera, selection, undo history and transient validation state. Revalidate on the server before persistence. Compare semantic equality after round trip.

**Isolation.** Capture the template ID, source revision and a deep copy of its terrain, object states and spawn markers in one consistent read. Later template edits or deletion cannot alter the copy. Use independent mutable domain state even though the test viewer is read-only. Exercise independence in both directions in Rust tests. Do not replace the shared demo room or expand its wire format.

## Delivery and verification

| Phase | End-to-end outcome | Required evidence |
| --- | --- | --- |
| M2.1 | Parse and validate an original fixture in Rust, generate TS types and render a read-only example. | Shared fixture round trip, generated type drift test, stacked floors, duplicate edges, missing landing, invalid ramp and map limits. |
| M2.2 | Create, list, reload, duplicate, update and delete templates from a minimal library. | Fresh and upgraded PostgreSQL, denied access, DB outage, two concurrent edits with one winner, stale delete and no partial writes. |
| M2.3 | Create a map, paint and erase floors, fill regions, save and reopen. Recover unsaved edits after interruption. | Mouse and keyboard flows, rectangular board framing, one undo per stroke, redo invalidation, safe cancellation and recovery of new and saved maps. |
| M2.4 | Add layers, edge pieces, stairs, ramps, props and starts. | Pick above and below a balcony after camera rotation. Test all four facings, boundary placements, support removal and undo. |
| M2.5 | Complete import/export, history and conflict recovery. | Round trip the tavern, reject oversized or malformed files and unknown assets, keep the draft after errors. Test stale drafts, concurrent tabs, unavailable storage and late saves. |
| M2.6 | Create and compare an independent test encounter. | Run the acceptance scenario below, capture scene evidence and repeat the [M1 live checks](../README.md#live-browser-checks) on a fresh API. |

### Acceptance scenario — Lantern Tavern

The [browser tests](../apps/web/tests/encounter.spec.ts) include two paths. One creates the layout from a stone rectangle through the real editor and compares the result with the original fixture, ignoring only newly allocated IDs and the test name. The other restores a moved crate, rejects a stale capture and compares a copy with a changed and then deleted source. The [file tests](../apps/web/tests/portable.spec.ts) check map ID independence and preservation of internal IDs. See [test setup](../README.md#live-browser-checks) for the screenshot and database requirements.

1. Build a 12×10 stone ground floor at z=0. Enclose it with perimeter walls and replace one south wall with a closed door. Place an entry spawn inside, a crate and a table.
2. Cover x=7–10 and y=2–4 at z=2 with a 10-foot balcony. Keep the ground underneath. Place Lookout at `(9,3,2)`. Clear ground at `(8,7,0)` and add a shared landing at `(8,6,1)`. Connect `(8,8,0)` to the landing and the landing to `(8,4,2)` with two straight stair flights. Keep ground under the upper flight at `(8,5,0)`. The bundled preview's posts and rails are visual cues only and add no collision or saved objects.
3. Inspect the ground, landing and balcony in top-down and rotated isometric views. Try an overlapping prop, an opposite-side duplicate wall and a ramp without support. Verify useful errors and unchanged data. Undo and redo a valid edit.
4. Save the tavern, move the crate and wait for local draft confirmation. Close the tab without saving. Reopen Maps in the same browser profile, restore the draft and verify the crate moved while the server revision stayed unchanged. Save explicitly and verify the recovery prompt clears.
5. Reload in another session and compare IDs, surfaces, connections, orientations, states and spawns. Export, import as a new template and compare content. Confirm no shared identity between templates.
6. Create a test encounter from the original. Change the door state and move a wall in the template, then save. Verify the encounter retains its original source revision, closed door and wall. Verify the existing M1 routes still work.
