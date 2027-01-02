# M8 — saved multiplayer fights

M8.4 adds a DM lobby and separate guest screens to the opt-in loopback guest API. Do not mount the local editor router on a public origin. The M1 live demo still uses public sample data; it is not an authenticated room.

## M8.1 — roles, ownership and visibility

The server's internal RoomPermissions binds one DM identity to one combat ID. Actor identity comes from the guest session (M8.2), never a body, URL parameter or selected browser role. Only the DM can add, change, reveal or revoke members. Up to 16 non-DM members is the prototype limit. A player can control multiple captured player combatants, but each combatant has at most one owner; enemy assignments, duplicate and foreign assignments are rejected. Spectators own nothing. Replacing membership clears its reveal.

Visibility starts empty. A DM-approved set of cells (including elevation), object IDs and token IDs is supplied per member. A token or prop is emitted only if its complete footprint is revealed and its ID is approved. An edge needs its ID and anchor cell; a stair or ramp needs its ID and both landings. These are conservative manual reveal rules, not automatic line of sight or a pathfinding graph. No hidden floor geometry is supplied. Visible objects may identify their public catalog asset; any future private asset requires separately authorized delivery. Map width and height, visible names and emblems, phase and round are public table information. Names of revealed tokens must be safe for public display. There is no display alias yet: revealing a token sends its captured profile name. Give an enemy with a secret identity a safe profile name before saving the fight.

| Data or action | DM | Player | Spectator |
| --- | --- | --- | --- |
| Saved full combat view | Yes | Never | Never |
| Sparse visible terrain/tokens | All | Explicit reveal | Explicit reveal |
| Exact current/max/temp HP, remaining movement and resources | All | Owned visible PCs only | No |
| Initiative order/current | All | Visible IDs only; hidden current is null | Same |
| Conditions, notes, profile abilities, defenses, collapse links, object HP, locked-door list and history | Yes | No in M8.1 | No |
| Spend action, bonus action or reaction; end turn | All, subject to rules | Owned visible PC, subject to turn rules | No |
| Movement and doors | All, subject to rules | No. The DM does it for them ([ADR-044](DECISIONS.md)) | No |
| Damage, healing, dice, condition and terrain changes, phase changes | Yes | No | No |
| Raw history, targeting, previews, command outcomes, private assets | DM-only | No until separately designed | No |

The Rust projection creates a distinct AudienceCombatView rather than serializing and redacting a DM view. It contains neither global revision nor raw event data. The public order only contains visible IDs. Hidden damage alone cannot alter the JSON. A public network stream must use per-recipient sequence/recovery; do not send a frame for an entirely unchanged public view or expose the authoritative ETag. Board dimensions and phase/round remain intentionally public. An absent edge/prop/floor means unknown to the client, not necessarily passable terrain.

The permission precheck is **not** authorization to execute a command. It already recognizes movement and doors, but the guest API does not accept them. Movement across hidden space could disclose a hidden blocker via success, failure, or a path. Before offering direct player movement, design a visible-only route policy with no unknown-cell traversal and no difference in error details for hidden and missing data; keep DM adjudication for unresolved cases. Gate before storage lookup, then recheck membership and ownership under the same room writer as revision/idempotency and mutation. Never forward DM errors, audit rows, receipts, or retry outcomes to audience members. The local editor still guards all DM operations.

## Invitation decision

User choice (2027-01-01): DM-created rooms with expiring player or spectator invitations, no third-party account for the prototype. Production DM identity and deployment policy remain open. The local editor's loopback development key is not a multiplayer account.

## M8.2 — guest API

With a development DATABASE_URL configured, run `VTT_LOCAL_EDITOR=1 VTT_GUEST_PORT=3012 cargo run --locked -p server`. Keep Vite on 127.0.0.1:5173. Leave VTT_GUEST_PORT unset to disable all saved-room routes. The guest API binds only to 127.0.0.1 on its own port. Use separate ports for editor, API and guest. Build the guest bundle before starting the API as described below.

The local operator uses the existing DM editor session on the original editor origin. The server assigns each room a private owner ID. This prototype trusts one local operator for all rooms. Anyone with local machine access can obtain the development editor session. Keep both origins local. Remote hosting requires separate DM authentication, HTTPS, rate-limit review and an authorization review.

| DM method and path | Result |
| --- | --- |
| POST /api/v1/combats/{fight}/rooms | SavedRoom containing roomId, guestPort and members |
| GET /api/v1/combats/{fight}/lobby | SavedRoom array with pending and joined members, visibility and assignments. No invite or session secrets. |
| POST /api/v1/saved-rooms/{room}/members/{member}/reveal | Replace visibility with an InviteSpec. Existing role and ownership must match. Returns 204. |
| POST /api/v1/saved-rooms/{room}/invitations | Submit InviteSpec JSON. Returns RoomInvitation with memberId, invite and expiresInSeconds. Save memberId for revocation. |
| DELETE /api/v1/saved-rooms/{room}/members/{member} | 204, immediately cancels a pending invitation or active membership |
| DELETE /api/v1/saved-rooms/{room} | 204, closes the room and cancels all access. The saved fight remains intact. |

InviteSpec requires role (player or spectator), owned (combatant IDs), cells (x/y/z), objects (edge, prop or connection IDs) and tokens (combatant IDs). Use empty arrays for no reveal. Ownership reserves PCs immediately and does not reveal them automatically. An invalid assignment or full room returns 409. The DM should include every cell of each token and its intended visible destinations. The DM can replace the reveal at any time through the reveal route or **Apply visibility**. Role and ownership stay fixed for the membership. Revoke and reissue to change those. Use public-safe names for visible creatures.

| Guest method and path | Result |
| --- | --- |
| POST /api/v1/guest/{room}/join | RedeemInvitation JSON containing only invite. Returns AudienceSession with session and expiresInSeconds. |
| GET /api/v1/guest/{room}/snapshot | Send Authorization: Bearer followed by a space and the session. Returns the latest AudienceCombatView. |

Use the guest listener directly with the exact Host (127.0.0.1:3012 in this example), Sec-Fetch-Site set to same-origin and Origin set to http://127.0.0.1:3012. A snapshot GET may omit Origin. For POST use application/json. Guest requests reject query strings. Keep credentials in memory, out of URLs, storage and logs. Missing, expired, mismatched or revoked credentials return a generic 404. The guest listener excludes editor, history, asset and demo routes. M8.3 adds the limited command route below. Snapshot reads check the session both before and after loading the saved fight. A fresh GET with a valid session recovers the latest view.

Prototype limits are 16 process-local rooms with 16 pending or active audience members each, 15-minute single-use invitations and eight-hour sessions from redemption. Restart clears rooms and credentials. Expired grants release their slots on the next invitation, reveal or lobby read. The server stores SHA-256 verifiers and atomically replaces the invite verifier on redemption. Concurrent redemption succeeds once. A lost join response requires revocation and a new invitation. JSON body limits are 256 KiB for invite settings and 512 bytes for redemption. The listener shares 240 valid-origin requests per 60-second window across all guests and returns 429 when exhausted.

Run `cargo test --locked -p server --test library multiplayer:: -- --ignored` with an isolated PostgreSQL DATABASE_URL for the end-to-end HTTP router exercise. The tests use in-process routers and a real saved fight. No internet deployment or browser session is required.

## M8.3 — live snapshots and player turns

Use the same separate guest origin and session as M8.2. See the M8.4 workflow below.

1. Open `/api/v1/guest/{room}/ws` on the guest listener. The server requires an exact guest Origin and Host. Only WebSocket upgrades also accept absent or same-site Fetch Metadata with that exact origin. Send one JSON text frame matching GuestSubscribe with only the session within five seconds. Never put a credential in the URL. Further client frames end the subscription. The listener caps inbound frames/messages at 512 bytes and concurrent sockets at 32.
2. The first GuestUpdate is a complete filtered replacement with sequence and view. Rust checks the latest saved fight each second and only sends a new frame for changed audience JSON. Multiple intervening edits can coalesce. Each membership has its own sequence, starting at 1 and shared across its connections. Hidden-only changes leave it unchanged. The sequence cannot be used as a DM revision.
3. On disconnect disable writes, discard callbacks from old sockets and reconnect with the same valid session. Replace the full view even on a sequence gap. A reconnect can return the same sequence. Clear cached state on membership changes. Revocation, closure and expiry end the subscription on refresh. The old HTTP snapshot still works for read-only inspection.
4. After receiving a frame, POST a GuestIntent to `/api/v1/guest/{room}/commands` with the same bearer header as snapshot, a new requestId UUID and expectedSequence from the last update. Only an owned visible PC may spend an action, bonus action or reaction, or end a turn. The combat rules still decide turn legality. Movement and doors remain DM-operated until hidden blockers and locks can be handled safely. No guest history, dice, damage, targeting or terrain commands.

Example body with illustrative IDs

```json
{"requestId":"85c36e7b-270e-4881-9ad0-f315a9fc01e0","expectedSequence":2,"command":{"kind":"spend","combatantId":"7337ae63-262e-4c65-9497-1af889466bce","resource":"reaction"}}
```

The request limit is 1 KiB. A 204 acknowledges acceptance or an identical accepted retry. Wait for the stream to update resources. A generic 409 calls for refresh and user review. A 404 denies an unavailable session, unauthorized action or malformed input. The shared rate limit returns 429. A missing reply or timeout can follow a commit. Reconnect and retry only the exact original body with the same request ID and sequence while still authorized. Never generate another ID for that retry.

DM and guest mutations lock the same PostgreSQL row. The command handler checks membership again under the registry lock, validates ownership and compares the latest visible snapshot with the member sequence. The event uses a request key scoped to room and member. The private payload records room, member and original expected sequence under guest. The existing actor column identifies the local operator and the DM history response retains its existing shape. Replays compare action and origin before acknowledging. No private event data or global revision is returned. This prototype holds the registry lock through the write and polls the database per socket. Profile both before remote hosting.

## M8.4 — local lobby and guest table

1. From the checkout root run `npm --prefix apps/web run build:guest` after installing web dependencies. Restart Rust after rebuilding. The guest listener reads a fixed list of files from apps/web/dist/guest at startup.
2. Configure a local development DATABASE_URL, then run `VTT_LOCAL_EDITOR=1 VTT_GUEST_PORT=3012 cargo run --locked -p server`. In a second terminal run `npm --prefix apps/web run dev`.
3. Open a saved combat on 127.0.0.1:5173. Expand **Multiplayer** and choose **Create room**. Reopen this panel after DM reload to recover the roster and restart two-second combat refresh. Joined means redeemed, even if the guest has disconnected.
4. Choose **Player** or **Spectator**. Assign control to each player's PC. Visibility starts empty, including owned tokens. Select whole floors to reveal their terrain and objects, then select individual tokens. A token needs its whole footprint visible. Use the API for finer cell or object selection. Changing a floor in the UI replaces fine-grained object selection across the selected floors.
5. Choose **Issue invitation**. Copy the code before switching invitations. Open **Open guest table** in a separate local browser context and paste the code within 15 minutes. The URL fragment contains only the room ID. Each code works once. Keep the tab open. Sessions last up to eight hours and stay in memory.
6. Select a member to **Apply visibility** during combat or **Revoke** access. Revoke and reissue to change ownership or recover after guest reload or leaving. Closing the room or restarting Rust clears room access. PostgreSQL retains the fight.
7. Guests see filtered initiative and terrain. Players can spend resources and end an eligible turn. The DM handles movement and doors. During disconnection commands are disabled. The guest tries three reconnects, then offers manual reconnect. **Retry request** after a lost reply resends the original ID, sequence and action.

Run `VTT_EXPECT_GUEST=1 npm --prefix apps/web run test:e2e -- multiplayer.spec.ts --workers=1` with Playwright Chromium and the above server against a disposable database. Tests create saved fights. Keep this prototype on loopback. Anyone on the host can access the development editor.

## Five-player acceptance

Use an empty disposable PostgreSQL database and export its DATABASE_URL. Stop any editor API on port 3001 and guest listener on 3012. Leave VTT_EXPECT_GUEST and VTT_API_URL unset. Install the web dependencies and Playwright Chromium first. Run these commands from the repository root on macOS or Linux.

```sh
cargo build --locked -p server
npm --prefix apps/web run build:guest
VTT_M8_SERVER="$PWD/target/debug/server" npm --prefix apps/web run test:e2e -- multiplayer.spec.ts --workers=1 -g 'five players'
```

The test starts and stops its own Rust process twice. Playwright serves the editor on port 5173. The test creates a tavern, five different PCs and a hidden enemy. It leaves their saved records in the disposable database. The standard CI job skips this opt-in test.

- Join five separate Chromium contexts and check each filtered stream for one correctly owned PC, no hidden enemy and no upper floor.
- Damage the hidden enemy and count frames across more than two polling intervals. Expect no update.
- After the server accepts an action, close that player's socket and drop the HTTP reply. Reconnect and replay the identical intent. Verify a single revision increase.
- End all five turns, let the DM finish the hidden turn, and check round two on every player screen.
- Reopen the DM view, revoke one player, restart Rust and compare the complete saved combat. Reinvite all five to a new room and advance initiative again.

## Remaining M8 sequence

1. M8.1 (complete) — internal permission precheck, audience DTOs, role-specific projection and tests, authentication decision.
2. M8.2 (complete) — invite/session lifecycle and guarded read-only saved room access; no player writes yet.
3. M8.3 (complete) — revisioned commands, filtered updates and reconnect/retry recovery with non-leaking validation.
4. M8.4 (complete) — lobby, DM reveal/ownership controls, player/spectator view and browser verification.
5. M8 gate ([passed locally](PROJECT_STATUS.md#m8-acceptance--passed-locally-on-2027-01-02)) — one DM and five players on the same room, separate browser contexts, interruptions, reconnect, no hidden data leaks, save/resume.

Destruction animation is deferred. Keep the existing static broken models and debris; do not expand terrain or art scope during M8.
