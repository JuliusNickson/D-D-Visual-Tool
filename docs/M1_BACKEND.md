# M1 local room protocol

Start the API with `cargo run --locked -p server` and the web app as described in the [README](../README.md). Keep both on loopback. Vite already proxies HTTP and WebSocket traffic under `/api`. No database is needed. The live battlefield is at `/battlefield/live`. Restart the API to restore spawn positions.

## Connections and state

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Reports API health, protocol version and database status. |
| `WS /api/v1/ws` | Exchanges hello, ping and pong for the sidebar connection indicator. |
| `GET /api/v1/maps/demo` | Returns the static map without tokens or a room revision. |
| `WS /api/v1/rooms/demo/ws` | Sends a snapshot on join and accepts `move` and `resync`. This is the live battlefield's source of truth. |

The [initial snapshot](../shared/demo-snapshot.json) includes a 20×20 floor, four blocked cells and two tokens at elevation 0. Horizontal coordinates run from 0 to 19. Every local client can control Scout. Sentry occupies a cell and stays fixed. The offline `/battlefield` preview uses a separate two-level fixture.

The [room client](../apps/web/src/services/useRoomSocket.ts) uses the page host and the corresponding WebSocket scheme. It imports [generated types](../shared/protocol.ts) through the [room protocol adapter](../apps/web/src/services/roomProtocol.ts), which checks incoming JSON at runtime. A snapshot replaces the map, tokens and revision in the Zustand store and clears pending input.

## Try one move

From the initial snapshot the Scout can step east from (9, 9, 0) to (10, 9, 0). Send text JSON with a fresh UUID from `crypto.randomUUID()` for each new intent. Use the current snapshot's token ID and revision.

```json
{"type":"move","protocolVersion":1,"roomId":"demo","requestId":"b8da37ee-e2cf-47ae-b801-8a32820d86c9","expectedRevision":0,"payload":{"entityId":"00000000-0000-0000-0000-000000000001","destination":{"x":10,"y":9,"z":0}}}
```

The room broadcasts a successful move to all subscribed clients. The UI allows one pending request and animates the token after confirmation.

```json
{"type":"entity_moved","protocolVersion":1,"roomId":"demo","requestId":"b8da37ee-e2cf-47ae-b801-8a32820d86c9","revision":1,"entityId":"00000000-0000-0000-0000-000000000001","position":{"x":10,"y":9,"z":0}}
```

## Recover from retries and races

- Apply the next revision once. Ignore already-applied revisions. Match confirmations and rejections to pending input by request ID.
- On a gap or `stale_revision`, pause input and send `{"type":"resync","protocolVersion":1,"roomId":"demo"}`. A rejection never advances local state. Malformed input may have a null request ID. Handle it without leaving input locked.
- Retrying an identical command returns the original result only to the sender. Changing its contents under the same ID yields `request_conflict`. The room retains the last 256 distinct valid-envelope move requests, including rule rejections. Resync before issuing a new intent after an uncertain disconnect.
- Reconnect with a new socket and discard events from the old socket. The initial snapshot is authoritative even if its revision is lower after a restart. A slow subscriber may receive a replacement snapshot instead of missed events.
- Only one orthogonal step is accepted per command. At spawn, north is blocked, west is occupied and south is open. Clicking another token selects it. The UI stops Sentry moves locally and the server independently rejects unauthorized commands.

## Verification and ownership

Codex owns Rust, the shared outputs and this contract. Regenerate from the repository root when the wire types or demo fixture change.

```sh
cargo run --locked -p protocol --bin export-contract
cargo run --locked -p server --example export-demo
cargo test --locked --workspace
```

The tests compare the generated declarations and fixture with Rust output and exercise real sockets. Cursor owns the [browser acceptance tests](CURSOR_HANDOFF.md).

This is one in-memory development room. Restarting Rust resets it even when PostgreSQL is connected. There is no user authentication, DM role, hidden data, initiative, movement budget or public multiplayer support. Keep the API and Vite private and do not forward their ports.
