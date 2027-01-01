# Saved combat for the local DM

Enable the [local DM library](../README.md#local-dm-library) with PostgreSQL. The API applies migration 0004 on startup. Use the existing [local editor transport](../apps/web/src/services/localEditor.ts) through Vite. The editor session expires on API restart. Retain the combat ID for reopening, acquire a new session and read the saved state. Keep the session credential in memory.

The [generated types](../shared/protocol.ts) come from [Rust](../crates/protocol/src/combat.rs). All four routes require the local editor guard. Responses use `Cache-Control: no-store`. The demo sockets and in-memory Skirmish exercise stay separate.

## Run a fight

Open [Combat](http://127.0.0.1:5173/battlefield/combat) and choose a saved map. Select a creature and click a tile to place it. On the keyboard, focus the board, aim with the arrows, change floors with brackets and press Enter. You can place several copies of the same profile.

1. Enter a whole initiative score for every creature. Use **Earlier** to move a row up for ties. **Save combat draft** captures the roster and map. Bookmark the resulting URL to reopen this fight later.
2. **Start combat** opens round one. Map numbers match the initiative ribbon. The current creature has a **Current** label. Select any ribbon entry to inspect its resources, spend its reaction or [adjust its HP](#hit-points).
3. Select an available resource to spend it. For movement, select the current creature, choose a destination on the board, then confirm walking or flight. The server returns final positions and balances. Use Skirmish for route previews and movement practice.
4. **End turn** advances the current creature even when inspecting someone else. At zero HP the button reads **Skip turn** and does the same thing. To skip a healthy creature, end its turn without acting. **Pause** preserves the turn. **End combat** requires confirmation and leaves a permanent read-only result.
5. The Combat page offers **Reopen last combat** when the browser can store the last ID. Older fights need their saved URL. **Refresh combat** reads other tabs’ changes. After a lost reply or a stale command, check the refreshed turn before acting. If a read fails, use **Reconnect**.

## Routes

| Request | Input | Success |
| --- | --- | --- |
| `POST /api/v1/map-templates/{id}/combats` | `CreateCombat`, up to 16 KiB | 201 `CombatReceipt` for a new draft, 200 for a retry |
| `GET /api/v1/combats/{id}` | Combat ID | 200 `CombatView` |
| `POST /api/v1/combats/{id}/commands` | `CombatIntent`, up to 8 KiB, with quoted combat revision in `If-Match` | 200 `CombatReceipt` |
| `GET /api/v1/combats/{id}/history` | Combat ID, optional `?before=` revision of 2 or more | 200 `CombatHistory` |

Send JSON with a fresh nonzero UUID in `requestId` for each operation. Creation uses the saved map revision in `expectedRevision`. Provide 1–32 placements with the saved profile ID and revision, minimum footprint cell `at` and a signed 32-bit manual initiative score. Multiple placements can share one profile. Each gets a distinct combatant ID. The draft starts at revision 1, round 0.

```json
{
  "requestId": "ef57c61b-8d58-4158-a736-6fc0c42f9426",
  "expectedRevision": 1,
  "combatants": [
    {
      "profileId": "f379d74a-f976-46c2-9bda-ca73514221dd",
      "profileRevision": 1,
      "at": { "x": 8, "y": 8, "z": 0 },
      "initiative": 14
    }
  ]
}
```

Use the map and profile IDs from the library. The example position supports a one-cell creature on Lantern Tavern. After creation use the returned `combat.id` for reads and commands. To start, send `If-Match: "1"` with this body.

```json
{
  "requestId": "3b27673a-235c-447d-b63a-b71ab1f1d831",
  "command": { "kind": "start" }
}
```

## Turn controls

Render `combat.order` in server order, highest first with ties in placement order. Join each turn to `combatants` by `combatantId`. The roster retains placement order. Each turn has separate availability flags for `action`, `bonusAction`, `reaction` and `interaction`, its free object interaction. The roster carries positions and both movement balances. The server returns the captured map and display fields only. Profile notes, private statistics and audit rows stay on the server.

| Command kind | Additional fields | Rule |
| --- | --- | --- |
| `start` | None | Open round 1 from draft. |
| `pause`, `resume` | None | Preserve the current creature and balances. |
| `endTurn` | `combatantId` | Advance from the current creature and refresh the incoming creature. Wrapping advances the round. |
| `spend` | `combatantId`, `resource` | Spend an available action or bonusAction on the current turn. Any creature can spend its reaction during active combat. |
| `walk`, `fly` | `combatantId`, `destination` with integer x, y, z | Move the current creature to a legal destination and charge the selected allowance. |
| `damage`, `heal`, `setTemporaryHp` | `combatantId`, integer `amount` | Adjust the selected creature during active combat. |
| `typedDamage` | `combatantId`, `parts` | Apply one hit using the target’s captured defenses. |
| `adjudicate` | `combatantId`, `status` | Set `pending`, `unconscious` or `defeated` at zero HP during active combat. |
| `roll` | `diceCount`, `dieSides`, `bonus`, optional `target` | Record a check or roll and apply typed damage together. |
| `overrideHp` | `combatantId`, `currentHp`, `temporaryHp`, `reason` | Correct both totals and record the previous values. |
| `applyCondition` | `effect` | Apply a [saved condition](M6_TARGETING.md#m64-saved-conditions) during active play. |
| `editCondition` | `conditionId`, `duration`, `note` | Update the countdown and note. |
| `removeCondition` | `conditionId` | Remove the effect and any concentration dependents. |
| `useDoor` | `combatantId`, `doorId`, `open` | Open or close a [bordering door](M7_TERRAIN.md#m71-doors-in-a-saved-fight) on the current turn. |
| `setDoor` | `doorId`, `state` | DM sets any door to `open`, `closed` or `locked`. |
| `setObjectHp` | `objectId`, `currentHp`, `maximumHp` | DM gives a [door, wall or prop](M7_TERRAIN.md#m73-breakable-objects-and-floors) HP. |
| `damageObject` | `objectId`, `amount` | Damage an object. It breaks at zero HP. |
| `breakObject` | `objectId` | Break an object directly. |
| `setBreakTrigger` | `objectId`, `cells` | [Link floor squares](M7_TERRAIN.md#m75-linked-supports) to an object so they drop when it breaks. An empty list unlinks. |
| `collapseFloor` | `cells` | Remove the floor from chosen squares. |
| `landCreature` | `combatantId`, `destination`, `damage` | Put down a creature that lost its floor. |
| `endCombat` | None | Finish active or paused play permanently. |

The active and paused phases have a `current` combatant ID. Draft and completed phases have `current: null`. Saved combat returns confirmed positions without route previews.

## Recovery

The quoted ETag matches the top-level `revision`. For a write, `combat.revision` is the same value. A retry of an accepted write returns the original `acceptedRevision` and the current combat view, which may have advanced. Keep the newest confirmed revision for that combat ID. On an uncertain result retry only the identical request with its original ID and precondition. Request IDs remain reserved for the life of the [audit history](ARCHITECTURE.md#m52a-saved-combat).

- **404** covers a denied session or missing resource. After restart, reacquire the editor session and GET the combat before continuing.
- **409** indicates a changed source during setup or a reused request ID with different input. Refresh the source or correct the request.
- **412** means the combat changed. GET it and let the DM reconsider the command. **428** requires the quoted revision.
- **400**, **413** and **415** cover malformed input, excessive size and incorrect content type. **422** covers invalid placements or rule violations. **503** indicates unavailable storage or unreadable saved state.

## Checks

With `DATABASE_URL` pointing to disposable PostgreSQL, run `cargo test --locked -p server --test library combat_api -- --include-ignored`. The [tests](../crates/server/tests/library/combat_api.rs) rebuild the router, editor session and pool. For a process restart check, start combat, spend a reaction, move and pause. Save the ID and view, restart the API on the same database and read with a new editor session. Verify the view matches, resume and advance through round two.

## Hit points

Each entry in `combat.order` includes `currentHp`, `maximumHp` and `temporaryHp`. Select a creature by its initiative entry or token. The inspector follows that creature across edits. When the turn advances it returns to the creature taking the new turn. At zero HP, **Down** flags a DM decision. The token stays in place and keeps its turn. Track death saves manually.

Choose **Final damage** when you have already applied modifiers. Use **Typed damage** for unadjusted amounts. Roll your own dice or use the [server dice](#dice-and-dm-edits). Choose **Healing** to restore HP or **Temp HP** to replace the current temporary total. For example, to apply ten final damage, send the following command with the current revision and a fresh request ID. Substitute the target combatant ID from the initiative order.

```json
{
  "requestId": "120db984-20f2-4f54-9fbc-3a1f9a05d57d",
  "command": { "kind": "damage", "combatantId": "ed121fc2-73b8-456e-ae88-f1c727409bf9", "amount": 10 }
}
```

During active combat, a health command can target any roster member without spending turn resources. Damage and healing take a final amount from 1 to 99,999. Damage consumes temporary HP first and stops at zero current HP. Healing restores current HP up to the captured maximum, including from zero. Replacing temporary HP sets a value from 0 to 99,999. Zero clears it. A stale, invalid or unchanged result leaves the revision and history intact.

## Typed damage and outcomes

Select **Typed damage**, enter the first type and amount and use **+ Add part** for additional components of the same hit. Submit once. For example, a creature resistant to cold, vulnerable to fire and immune to poison takes 10 damage from this command. Cold contributes 2, fire contributes 8 and poison contributes 0. With 5 temporary HP it loses only 5 current HP.

```json
{
  "kind": "typedDamage",
  "combatantId": "ed121fc2-73b8-456e-ae88-f1c727409bf9",
  "parts": [
    { "damageType": "cold", "amount": 3 },
    { "damageType": "fire", "amount": 4 },
    { "damageType": "cold", "amount": 1 },
    { "damageType": "poison", "amount": 9 }
  ]
}
```

Send this object as `command` inside the usual request envelope. A fully prevented hit returns 422 and leaves HP, history and revision unchanged. Keep the same request ID when retrying an uncertain write.

At zero HP, `downStatus` starts as `pending`. Select **Unconscious** or **Defeated** to record the DM decision, or **Pending** to reopen it. Decisions are saved annotations. They leave movement, actions and initiative under DM control. Healing above zero resets `downStatus` to null. Death saves are manual.

## Dice and DM edits

These commands use the same local DM session, request ID and revision as final damage. They require active combat and spend no turn resources. The browser inspector supports both final and typed amounts.

For a check, send `{"kind":"roll","diceCount":1,"dieSides":20,"bonus":3}` as the command. For damage, include a target as in this example.

```json
{
  "requestId": "149b7b1c-33fd-43ce-b086-48d850902378",
  "command": {
    "kind": "roll",
    "diceCount": 2,
    "dieSides": 6,
    "bonus": 1,
    "target": { "combatantId": "ed121fc2-73b8-456e-ae88-f1c727409bf9", "damageType": "fire" }
  }
}
```

Roll 1–100 dice with 4, 6, 8, 10, 12, 20 or 100 sides and a bonus from −100 to 100. The server supplies each face. The receipt’s `outcome` contains `kind: "roll"`, `faces`, the signed `total` including the bonus and `damage`. Damage is null for a check. A targeted roll floors the total at zero and reports damage after defenses, before HP limits. Even a zero-damage roll records a revision. Retrying the original request returns the original outcome with the latest view. Never apply the returned damage again.

In the browser, set **Dice**, **Sides** and **Bonus** in the inspector, then roll. Tick **Apply as damage to** the inspected creature and choose a type to apply the result. The dice stay filled in for the next roll. The damage target must be ticked again after every change. **Roll result** shows the server’s faces, total and damage.

To fix a mistake choose **Correct HP**, set both totals and give a reason.

Use `overrideHp` for corrections. Set current HP between zero and the captured maximum and temporary HP between zero and 99,999. Supply a one-line reason of 1–200 characters after trimming. The receipt’s `outcome` reports `previousHp`, `previousTemporaryHp`, `currentHp` and `temporaryHp`. The private event retains the reason. An unchanged correction returns 422.

## Combat log

The Combat screen lists every accepted change below the board, newest first. **Show earlier** loads older entries. The log survives refresh and API restarts because it is read from the audit history for each new revision. If a reply is lost, check here to see whether the change was accepted. A failed log read shows **Reload log** and leaves the turn controls working.

`GET /api/v1/combats/{id}/history` returns `revision`, the latest combat revision, and up to 50 `events`. Each has its `revision`, UTC time `at`, the accepted `command` and the stored `outcome` when the command has one. Rolls, HP corrections, ended conditions, door use, object damage and floor collapses can have outcomes. Creation is revision 1 with `command: null`. Pass the oldest revision received as `before` for the next page and stop at revision 1. The reasons for corrections are included, so this route is for the DM only. Never forward it to players. Request IDs, the actor and captured sources stay on the server. Fights saved before M5.3 have a log too.

## Combatant health in Rust

For typed damage, supply 1–32 components with amounts of 1–99,999 each. The [resolver](../crates/combat-core/src/skirmish/combat/damage.rs) adds amounts of the same type before applying defenses. Immunity reduces that type to zero. Otherwise resistance halves the subtotal, rounding down, then vulnerability doubles it. Each applies at most once. For example, two fire components of 3 against fire resistance deal 3 total. Apply the combined result to temporary HP first. A fully negated hit leaves the revision and audit history unchanged. The existing final damage command bypasses defenses.

The server rebuilds all three defense lists from the captured profile on every load. Missing vulnerability and immunity lists in earlier version 1 profiles default to empty. Existing saves without a decision use pending at zero HP.

At zero current HP, `HitPoints::is_defeated()` flags the creature for DM review. It still occupies its space and takes its place in initiative. Death saves remain manual. Temporary HP alone leaves the flag set. Healing above zero clears it.

Turn changes preserve both HP values. The private snapshot omits `hp` at full health with no temporary HP, matching M5.2 saves. Otherwise it stores both `current` and `temporary`. Loading validates them against the captured maximum and temporary HP limit. The reusable profile never receives combat updates.
