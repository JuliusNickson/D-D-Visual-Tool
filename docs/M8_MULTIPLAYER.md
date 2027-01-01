# M8 — saved multiplayer fights

M8.2 adds an opt-in loopback guest API to the M8.1 permission layer. Do not mount the local editor router on a public origin. The M1 live demo still uses public sample data; it is not an authenticated room.

## M8.1 — roles, ownership and visibility

The server's internal RoomPermissions binds one DM identity to one combat ID. Actor identity must eventually come from authenticated session resolution, never a body, URL parameter or selected browser role. Only the DM can add, change, reveal or revoke members. Up to 16 non-DM members is the prototype limit. A player can control multiple captured player combatants, but each combatant has at most one owner; enemy assignments, duplicate and foreign assignments are rejected. Spectators own nothing. Replacing membership clears its reveal.

Visibility starts empty. A DM-approved set of cells (including elevation), object IDs and token IDs is supplied per member. A token or prop is emitted only if its complete footprint is revealed and its ID is approved. An edge needs its ID and anchor cell; a stair or ramp needs its ID and both landings. These are conservative manual reveal rules, not automatic line of sight or a pathfinding graph. No hidden floor geometry is supplied. Visible objects may identify their public catalog asset; any future private asset requires separately authorized delivery. Map width and height, visible names and emblems, phase and round are public table information. Names of revealed tokens must be safe for public display. Use a DM-approved display alias before exposing an enemy whose true name is secret.

| Data or action | DM | Player | Spectator |
| --- | --- | --- | --- |
| Saved full combat view | Yes | Never | Never |
| Sparse visible terrain/tokens | All | Explicit reveal | Explicit reveal |
| Exact current/max/temp HP, remaining movement and resources | All | Owned visible PCs only | No |
| Initiative order/current | All | Visible IDs only; hidden current is null | Same |
| Conditions, notes, profile abilities, defenses, collapse links, object HP, locked-door list and history | Yes | No in M8.1 | No |
| Movement, door interaction, spend, end turn | All, subject to rules | Owned visible PC, visible destination/door, subject to further path/turn checks | No |
| Damage, healing, dice, condition and terrain changes, phase changes | Yes | No | No |
| Raw history, targeting, previews, command outcomes, private assets | DM-only | No until separately designed | No |

The Rust projection creates a distinct AudienceCombatView rather than serializing and redacting a DM view. It contains neither global revision nor raw event data. The public order only contains visible IDs. Hidden damage alone cannot alter the JSON. A public network stream must use per-recipient sequence/recovery; do not send a frame for an entirely unchanged public view or expose the authoritative ETag. Board dimensions and phase/round remain intentionally public. An absent edge/prop/floor means unknown to the client, not necessarily passable terrain.

The permission precheck is **not** authorization to execute a command. Movement across hidden space could disclose a hidden blocker via success, failure, or a path. Before offering direct player movement, design a visible-only route policy with no unknown-cell traversal and no difference in error details for hidden and missing data; keep DM adjudication for unresolved cases. Gate before storage lookup, then recheck membership and ownership under the same room writer as revision/idempotency and mutation. Never forward DM errors, audit rows, receipts, or retry outcomes to audience members. The local editor still guards all DM operations.

## Invitation decision

User choice (2027-01-01): DM-created rooms with expiring player or spectator invitations, no third-party account for the prototype. Production DM identity and deployment policy remain open. The local editor's loopback development key is not a multiplayer account.

## M8.2 — guest API

With a development DATABASE_URL configured, run `VTT_LOCAL_EDITOR=1 VTT_GUEST_PORT=3012 cargo run --locked -p server`. Keep Vite on 127.0.0.1:5173. Leave VTT_GUEST_PORT unset to disable all saved-room routes. The guest API binds only to 127.0.0.1 on its own port. Use separate ports for editor, API and guest. No lobby or guest HTML is bundled yet.

The local operator uses the existing DM editor session on the original editor origin. The server assigns each room a private owner ID. This prototype trusts one local operator for all rooms. Anyone with local machine access can obtain the development editor session. Keep both origins local. Remote hosting requires separate DM authentication, HTTPS, rate-limit review and an authorization review.

| DM method and path | Result |
| --- | --- |
| POST /api/v1/combats/{fight}/rooms | SavedRoom containing roomId |
| POST /api/v1/saved-rooms/{room}/invitations | Submit InviteSpec JSON. Returns RoomInvitation with memberId, invite and expiresInSeconds. Save memberId for revocation. |
| DELETE /api/v1/saved-rooms/{room}/members/{member} | 204, immediately cancels a pending invitation or active membership |
| DELETE /api/v1/saved-rooms/{room} | 204, closes the room and cancels all access. The saved fight remains intact. |

InviteSpec requires role (player or spectator), owned (combatant IDs), cells (x/y/z), objects (edge, prop or connection IDs) and tokens (combatant IDs). Use empty arrays for no reveal. Ownership reserves PCs immediately and does not reveal them automatically. An invalid assignment or full room returns 409. The DM should include every cell of each token and its intended visible destinations. The reveal stays fixed for this membership. Revoke and reissue to replace it. Use public-safe names for visible creatures.

| Guest method and path | Result |
| --- | --- |
| POST /api/v1/guest/{room}/join | RedeemInvitation JSON containing only invite. Returns AudienceSession with session and expiresInSeconds. |
| GET /api/v1/guest/{room}/snapshot | Send Authorization: Bearer followed by a space and the session. Returns the latest AudienceCombatView. |

Use the guest listener directly with the exact Host (127.0.0.1:3012 in this example), Sec-Fetch-Site set to same-origin and Origin set to http://127.0.0.1:3012. A GET may omit Origin. For POST use application/json. Guest requests reject query strings. Keep credentials in memory, out of URLs, storage and logs. Missing, expired, mismatched or revoked credentials return a generic 404. The guest listener has no editor, history, command, asset or demo routes. Snapshot reads check the session both before and after loading the saved fight. A fresh GET with a valid session recovers the latest view.

Prototype limits are 16 process-local rooms with 16 pending or active audience members each, 15-minute single-use invitations and eight-hour sessions from redemption. Restart clears rooms and credentials. Expired grants release their slots on the next invitation. The server stores SHA-256 verifiers and atomically replaces the invite verifier on redemption. Concurrent redemption succeeds once. A lost join response requires revocation and a new invitation. JSON body limits are 256 KiB for invite settings and 512 bytes for redemption. The listener shares 240 valid-origin requests per 60-second window across all guests and returns 429 when exhausted. It is intended for manual refresh during this step.

Run `cargo test --locked -p server --test library multiplayer:: -- --ignored` with an isolated PostgreSQL DATABASE_URL for the end-to-end HTTP router exercise. The tests use in-process routers and a real saved fight. No internet deployment or browser session is required.

## Remaining M8 sequence

1. M8.1 (complete) — internal permission precheck, audience DTOs, role-specific projection and tests, authentication decision.
2. M8.2 (complete) — invite/session lifecycle and guarded read-only saved room access; no player writes yet.
3. M8.3 (next) — revisioned commands, filtered updates and reconnect/retry recovery with non-leaking validation.
4. M8.4 — lobby, DM reveal/ownership controls, player/spectator view and browser verification.
5. M8 gate — one DM and five players on the same room, separate browser contexts, interruptions, reconnect, no hidden data leaks, save/resume.

Destruction animation is deferred. Keep the existing static broken models and debris; do not expand terrain or art scope during M8.
