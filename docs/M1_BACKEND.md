# M1 local room and Cursor handoff

Start the API with `cargo run --locked -p server` and the web app as described in the [README](../README.md). Keep both on loopback. Vite already proxies HTTP and WebSocket traffic under `/api`. No database is needed. The live battlefield is at `/battlefield/live`. Restart the API to restore spawn positions.

## Connect the battlefield

1. Work in `apps/web` on a separate branch that includes the backend commit. Keep the existing connectivity check on `/api/v1/ws`. Open a separate WebSocket to `/api/v1/rooms/demo/ws` using the page host and the corresponding WS scheme.
2. Wait for a `snapshot`. It includes the map and all visible tokens. Replace the room store on every snapshot and clear pending input. The optional `GET /api/v1/maps/demo` returns the same static map for a preview. Do not overwrite live state with a late preview response.
3. Render the 20×20 floor, four blocked cells and two tokens from the snapshot. Horizontal coordinates are 0–19. Each cell measures 5 feet. The tuple (x, y, z) identifies a surface with z = 0 in this demo. Place the center at Three.js (x + 0.5, z, y + 0.5). Apply any centering offset to the whole board and invert it before picking.
4. Allow selection of a controllable token and preview a destination. Send one pending move at a time. Both clients control the Scout for this test. The Sentry occupies a cell and cannot be moved. Use simple meshes if assets are unavailable.
5. Animate only a confirmed `entity_moved`. Display a readable reason for a rejection. Disable moves while disconnected or waiting for a fresh snapshot.

Use [shared/protocol.ts](../shared/protocol.ts) for types and [shared/demo-snapshot.json](../shared/demo-snapshot.json) as a reference for the initial state. From a file directly in `apps/web/src/services` the type import is

```ts
import type { RoomCommand, RoomEvent } from '../../../../shared/protocol'
```

Validate incoming JSON before updating the store. The generated types provide compile-time checks only. Keep the socket and store separate from React Three Fiber meshes.

## Try one move

From the initial snapshot the Scout can step east from (9, 9, 0) to (10, 9, 0). Send text JSON with a fresh UUID from `crypto.randomUUID()` for each new intent. Use the current snapshot's token ID and revision.

```json
{"type":"move","protocolVersion":1,"roomId":"demo","requestId":"b8da37ee-e2cf-47ae-b801-8a32820d86c9","expectedRevision":0,"payload":{"entityId":"00000000-0000-0000-0000-000000000001","destination":{"x":10,"y":9,"z":0}}}
```

Both clients receive the same confirmation.

```json
{"type":"entity_moved","protocolVersion":1,"roomId":"demo","requestId":"b8da37ee-e2cf-47ae-b801-8a32820d86c9","revision":1,"entityId":"00000000-0000-0000-0000-000000000001","position":{"x":10,"y":9,"z":0}}
```

## Recover from retries and races

- Apply the next revision once. Ignore already-applied revisions. Match confirmations and rejections to pending input by request ID.
- On a gap or `stale_revision`, pause input and send `{"type":"resync","protocolVersion":1,"roomId":"demo"}`. A rejection never advances local state. Malformed input may have a null request ID. Handle it without leaving input locked.
- Retrying an identical command returns the original result only to the sender. Changing its contents under the same ID yields `request_conflict`. The room retains the last 256 distinct valid-envelope move requests, including rule rejections. Resync before issuing a new intent after an uncertain disconnect.
- Reconnect with a new socket and discard events from the old socket. The initial snapshot is authoritative even if its revision is lower after a restart. A slow subscriber may receive a replacement snapshot instead of missed events.
- Only one orthogonal step is accepted per command. At spawn, north is blocked, west is occupied and south is open. Test clicking the Sentry, a diagonal, and an outside cell too. Invalid moves must leave both clients unchanged.

## Verification and ownership

Codex owns Rust, the shared outputs and this contract. Regenerate from the repository root after a Rust change.

```sh
cargo run --locked -p protocol --bin export-contract
cargo run --locked -p server --example export-demo
cargo test --locked --workspace
```

The tests compare the generated declarations and fixture with Rust output and exercise real sockets. Cursor owns the browser acceptance test. Open two independent browser contexts, move the Scout in one, verify both rendered positions, reject an illegal step, and reconnect one client after another move.

This is one in-memory development room. Restarting Rust resets it even when PostgreSQL is connected. There is no user authentication, DM role, hidden data, initiative, movement budget or public multiplayer support. Keep the API and Vite private and do not forward their ports.
