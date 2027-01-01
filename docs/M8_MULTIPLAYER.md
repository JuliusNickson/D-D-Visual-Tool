# M8 — saved multiplayer fights

M8.1 builds a permission and projection boundary before network exposure. Do not mount the local editor router on a public origin. The M1 live demo still uses public sample data; it is not an authenticated room.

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

The permission precheck is **not** authorization to execute a command. Movement across hidden space could disclose a hidden blocker via success, failure, or a path. Before offering direct player movement, design a visible-only route policy with no unknown-cell traversal and no difference in error details for hidden and missing data; keep DM adjudication for unresolved cases. Gate before storage lookup, then recheck membership and ownership under the same room writer as revision/idempotency and mutation. Never forward DM errors, audit rows, receipts, or retry outcomes to audience members. Existing local routes are intentionally unchanged.

## Invitation decision

User choice (2027-01-01): DM-created rooms with expiring player or spectator invitations, no third-party account for the prototype. Production DM identity and deployment policy remain open. The local editor's loopback development key is not a multiplayer account.

M8.2 should implement the following before serving saved rooms over a network:

- Explicit DM room creation through a trusted operator session. Bind an opaque room ID to a saved combat and owner. No anonymous room creation or self-selected role.
- Generate high-entropy single-use invitations, scoped to room, membership role and assigned PCs. Expire and revoke independently; validate and consume atomically. Store token verifiers, not raw secrets. Do not place credentials in logs or query strings. Submit an invite via a POST body and exchange for a scoped session credential.
- Authenticate every read and write; enforce expiry, revocation, origin, request size and rate limits. Use HTTPS and secure cookie or equivalent credential transport. Prevent cross-room access and ensure public demo/local editor remain separate.
- Persist membership and reveal state deliberately, or explicitly label a prototype room as process-local. Reconnect must reauthenticate and resolve current membership; expiry/revocation must stop existing subscriptions as well as new ones.
- Use a separate stream contract with per-audience ordering, generic denials and request IDs scoped to actor and room. Recheck access on retries; never replay private outcomes.
- Start with read-only filtered snapshots and test DM/player/spectator payloads, invitation reuse, expiry, revocation, cross-room access and no hidden details. Only then expose player commands. Review security before any non-loopback deployment.

## Remaining M8 sequence

1. M8.1 (complete) — internal permission precheck, audience DTOs, role-specific projection and tests, authentication decision.
2. M8.2 (next) — invite/session lifecycle and guarded read-only saved room access; no player writes yet.
3. M8.3 — revisioned commands, filtered updates and reconnect/retry recovery with non-leaking validation.
4. M8.4 — lobby, DM reveal/ownership controls, player/spectator view and browser verification.
5. M8 gate — one DM and five players on the same room, separate browser contexts, interruptions, reconnect, no hidden data leaks, save/resume.

Destruction animation is deferred. Keep the existing static broken models and debris; do not expand terrain or art scope during M8.
