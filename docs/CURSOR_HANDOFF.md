# Cursor handoff

Start with [Next task](PROJECT_STATUS.md#next-task). Check main and open PRs before editing. Coordinate Rust and generated protocol changes with Codex. Keep the [Lantern Tavern scenario](M2_MAP_EDITOR.md#acceptance-scenario--lantern-tavern) as a regression test.

## M8.2 — next task

Read [M8 multiplayer](M8_MULTIPLAYER.md). The Rust-only M8.1 foundation exports AudienceCombatView. It is a sparse allowlisted view and not a MapTemplate or full CombatView. No saved room network API exists yet. Codex owns invite/session and guarded read-only routes; Cursor can plan lobby, role layouts, sparse rendering and disconnect UX, but must wait for the actual generated endpoint contract. Do not simulate permissions by filtering the DM payload. The DM-only local library and M1 public demo remain separate and loopback-only.

The user selected expiring DM-created invitations, with no external accounts in the prototype. Do not add authentication providers, invent credential formats or mount public routes on the local editor. Preserve the approved role/ownership/reveal matrix. Start browser verification once routes exist with a DM and a player in separate contexts and inspect network payloads. Then cover spectators, revoked membership, reconnect, and five players. Player writes, history and targeting must wait for their own non-leaking contract. Animations are deferred.

## M7 — interactive terrain

The [door panel](../apps/web/src/features/combat/DoorPanel.tsx) and [overlay](../apps/web/src/features/combat/DoorOverlay.tsx) follow the [M7.2 behavior](M7_TERRAIN.md#m72-door-controls). [Door helpers](../apps/web/src/features/combat/doors.ts) only explain what the server would refuse. Rust decides. Door targets are the one overlay object that opts in to [picking](../apps/web/src/engine/picking.ts). Keep a creature's `useDoor` separate from the DM's `setDoor`, and preserve the [browser tests](../apps/web/tests/doors.spec.ts) for phone width, map picking and stale tabs. The [destruction controls](M7_TERRAIN.md#m74-destruction-controls) preview consequences locally. Only confirmed terrain changes the board. Preserve the [browser tests](../apps/web/tests/terrain.spec.ts) for phone width, stacked floors, keyboard selection and stale revisions.

[Support links](M7_TERRAIN.md#m75-linked-supports) use the same preview. Keep the lethal-hit browser check. The server returns one outcome for the whole collapse. Never send a follow-up collapse from React.

## M6 — targeting and effects

The [ruler and area preview](M6_TARGETING.md#m63-ruler-and-areas) use the generated contract and the captured abilities. Keep [preview queries](../apps/web/src/features/combat/useTargeting.ts) scoped to the fight, revision and request. Render the server cells and keep target overrides local. Preserve keyboard aiming, the floor filter, a separate damage confirmation and the [stacked tavern test](../apps/web/tests/targeting.spec.ts).

[Condition controls](../apps/web/src/features/combat/ConditionControls.tsx) use confirmed IDs and countdowns. Preserve the [expiry and concentration tests](../apps/web/tests/targeting.spec.ts) and the same-revision combat log. Keep the HP editor and condition editor keys distinct.

## M5 — initiative and combat

M5.1 is merged. The [Rust rules](../crates/combat-core/src/skirmish/combat.rs) break initiative ties in the order the DM supplies. Only the current creature can walk, fly or spend an action or bonus action. Any creature with a reaction available can spend it during active combat. Each creature refreshes its own resources at the start of its turn.

The [Combat screen](../apps/web/src/features/combat/Combat.tsx) uses the [saved combat API](M5_COMBAT.md) and [generated types](../shared/protocol.ts). It shares placement and rendering with Skirmish. Keep movement practice independent. The saved fight URL contains the combat ID. A new editor session can reopen it after restart. The [browser tests](../apps/web/tests/combat.spec.ts) cover ties, recovery and turn controls.

[Health](../apps/web/src/features/combat/Health.tsx) uses the inspected combatant ID. Keep final damage separate from typed damage so modifiers apply only once. Display confirmed totals and keep downed tokens selectable.

[Typed damage and outcomes](M5_COMBAT.md#typed-damage-and-outcomes) use the saved combat contract. Keep the profile defense lists independent. Preserve the mixed-hit phone test, zero-HP decisions and the two-copy recovery test. Use [the M5.3c contract](M5_COMBAT.md#dice-and-dm-edits) for rolls and HP corrections. A targeted roll already applies damage. Keep rolls and rule calculations in Rust.

[Dice](../apps/web/src/features/combat/Dice.tsx) shows the validated `CombatReceipt.outcome` for the current revision only. The [log](../apps/web/src/features/combat/Log.tsx) reads the [DM-only history](M5_COMBAT.md#combat-log) again for each revision, so never append entries locally. After a lost reply, refresh and check the log instead of resending. Any later retry must reuse the original request ID, body and revision. Require the damage target to be chosen again after each change. The [combat tests](../apps/web/tests/combat.spec.ts) include the [two-round gate](DEVELOPMENT_PLAN.md#m53--combat-resolution).

## Special movement controls

The [skirmish screen](M4_MOVEMENT.md#skirmish-screen) uses [MovementControls](../apps/web/src/features/skirmish/MovementControls.tsx), [useMoves](../apps/web/src/features/skirmish/useMoves.ts) and [runtime validation](../apps/web/src/features/skirmish/roster.ts). Preserve the [browser tests](../apps/web/tests/skirmish.spec.ts) for keyboard flight, teleport range, an interrupted push, cancellation, stale previews and lost replies. Never animate an unconfirmed path or charge walking for flight. DM overrides stay separate.

## Movement regression checks

Follow the [M4 sequence](DEVELOPMENT_PLAN.md#m4--movement--elevation-weeks-78). The [walking graph and confirmed costs](M4_MOVEMENT.md) are in Rust. Keep the web preview aligned with the generated contract.

1. **Merged in [PR #16](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/16).** Reviewed [the current renderer](../apps/web/src/engine/Battlefield.tsx), [camera](../apps/web/src/engine/TacticalCamera.tsx) and active-level picking. The hover now follows camera turns and zoom under a still pointer. Preserve the current editor controls.
2. **Covered by PR #16.** [Stacked picking tests](../apps/web/tests/stacked-picking.spec.ts) select and outline (8,3) on Lantern Tavern at 0 and 10 feet in both views through four quarter turns. Selecting a floor cannot imply that it is reachable.
3. **Merged in [PR #19](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/19).** [Walk practice](../apps/web/src/features/walks) adds the ruler and reachable overlay in a separate Lantern Tavern view. It handles tile input through the `TileTool` interface in [Battlefield](../apps/web/src/engine/Battlefield.tsx). Keep editor clicks, saved-map comparison, M3 practice and the live Scout independent.

### Web acceptance checks

- **M4.3 animation is merged in [PR #20](https://github.com/JuliusNickson/D-D-Visual-Tool/pull/20).** A scene token’s `route` holds confirmed cells to walk once. [TokenView](../apps/web/src/engine/TokenView.tsx) glides directly when it is omitted, which the live room relies on. Use direct placement for teleports and recovered positions.
- **The [skirmish screen](M4_MOVEMENT.md#skirmish-screen) moves creatures.** [useMoves](../apps/web/src/features/skirmish/useMoves.ts) holds the range, route, confirmation and DM override. [OverridePanel](../apps/web/src/features/skirmish/OverridePanel.tsx) is the override form. [roster.ts](../apps/web/src/features/skirmish/roster.ts) checks every reply: a stop comes from `reachable`, a waypoint from `reachable` or `passing`, and a move may change only its creature. [Real API tests](../apps/web/tests/skirmish.spec.ts) cover it. [TokenView](../apps/web/src/engine/TokenView.tsx) already centers wide creatures along it. [useTileAim](../apps/web/src/features/walks/useTileAim.ts) and [RouteOverlay](../apps/web/src/features/walks/WalkOverlay.tsx) are shared with Walk practice.
- Read the [endpoint table](M4_MOVEMENT.md#contract) and [working browser example](../apps/web/tests/walking-contract.spec.ts). Import the generated walk types. Use `localEditor()` and runtime validation. A disabled editor leaves offline preview usable.
- Start only when the DM asks. Opening the screen or replaying a React effect must never replace an active walk. Draw the walker at `view.position` and highlights from `view.reachable`. Key each cell by all three coordinates. Exclude overlays from picking.
- Preview the hovered or keyboard-focused destination. Discard stale results when the destination, session or revision changes. Show cumulative feet, destination elevation, and available movement in text. Give an accessible explanation for blocked choices. A floor change or camera turn never spends movement.
- Require explicit confirmation before sending a move. Lock repeat input while pending. Apply the returned view on success. A 422 preserves confirmed state, a 412 needs refresh and a 404 can offer a restart. Animate only the path in an accepted reply. Place every recovered position directly.
- Test both camera modes and four orientations at (8, 3, 2) versus the same x/y on Ground. At (8, 3), verify 30 ft on Ground and 25 ft on Balcony. Confirm the balcony move, check 5 ft remains, then move to (9, 3, 2) to reach zero. Include keyboard-only use, a narrow screen, rejection, cancellation and out-of-order previews. [Real API tests](../apps/web/tests/walking-contract.spec.ts) and [scripted failure tests](../apps/web/tests/walking.spec.ts) cover this list.
- Run the [walk exercise](M4_MOVEMENT.md#try-the-api) and [regression suites](../README.md#live-browser-checks). Update project status with results and remaining work.

## Profiles regression checks

Use the [profile guide](M3_PROFILES.md) and [Playwright scenarios](../apps/web/tests/profiles.spec.ts). Keep the examples available offline. Check two-tab save conflicts and damage A while B and the saved source stay unchanged. The practice panel uses server-confirmed HP. Preserve separate revisions for profiles and practice.

## Maps regression checks

- Work in [features/maps](../apps/web/src/features/maps). Keep drafts independent of saved maps and retain offline editing when the local library is disabled.
- Use the existing geometry checks for placement feedback. Keep the active level in logical coordinates and test a rotated board and a narrow screen.
- Reuse the checked portable document and read-only map preview. Compare a saved revision with an independent test encounter after a door change and a wall move. Never send unsaved edits to the encounter endpoint.
- Run the [browser checks](../README.md#live-browser-checks), including the two opt-in modes separately. Update the status and handoff with actual coverage.

## M1 shared movement acceptance record

**M1 is complete on main at `7ebbf94`.** Preserve both battlefield modes. See [project status](PROJECT_STATUS.md) for verification results.

## What shipped

| Component | Responsibility |
| --- | --- |
| [Scene data](../apps/web/src/engine/sceneData.ts) and [battlefield](../apps/web/src/engine/Battlefield.tsx) | The same renderer and roster consume either the two-level local preview or the flat live snapshot. Only the live route sends moves. |
| [Room socket](../apps/web/src/services/useRoomSocket.ts) and [parser](../apps/web/src/services/roomProtocol.ts) | Open the [demo socket](M1_BACKEND.md), validate incoming messages, request resync and reconnect after close. |
| [Room store](../apps/web/src/stores/roomStore.ts) and [state transitions](../apps/web/src/stores/roomState.ts) | Track one pending request, apply consecutive revisions and replace public state on a snapshot. |
| [Token view](../apps/web/src/engine/TokenView.tsx) | Move the model, selection ring and label toward confirmed positions. Reduced motion snaps to the new position. The tile highlight follows the confirmed cell. |

## Reproduce the live check

Follow the [live browser setup](../README.md#live-browser-checks). Use a fresh API for each run. To try the sequence manually, open [Live room](http://127.0.0.1:5173/battlefield/live) in two independent browser contexts.

1. Both clients start with Scout at `(9, 9, 0)`, Sentry at `(8, 9, 0)` and four blocked cells.
2. In A, select Scout and click `(9, 8, 0)`. Expect a blocked message and unchanged positions. Select Sentry and click an empty neighbor. The client reports that the token cannot move.
3. Select Scout again. Click `(10, 9, 0)` and check both views. In B, rotate the camera, switch to top-down and select Scout on the map.
4. Close B. In A, move Scout to `(10, 10, 0)`. Open a new context and confirm it receives the current position.

## What the tests verify

- [Live Playwright](../apps/web/tests/live-room.spec.ts) runs this sequence with two Chromium contexts. It checks token labels’ `data-cell` values, status text, blocked count and canvas selection. Rejoining uses a new context. Automatic reconnect in an existing tab and animation frames are outside this test.
- [Preview and handshake Playwright](../apps/web/tests/workshop.spec.ts) covers camera controls, selection, elevated picking, narrow layouts and the separate API handshake. Only the handshake and live room tests require `VTT_EXPECT_API=1`.
- [Parser](../apps/web/src/services/roomProtocol.test.ts) and [store](../apps/web/src/stores/roomState.test.ts) tests cover invalid frames, duplicate revisions, old sockets, gaps, rejected moves and a lower snapshot revision after restart.
- [Rust room tests](../crates/server/tests/m1_room.rs) exercise real sockets, including stale and out-of-bounds requests, forbidden Sentry moves, retries, competing commands, resync and rejoining. Run `cargo test --locked -p server --test m1_room` from the repository root.
