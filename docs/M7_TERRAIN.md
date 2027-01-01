# Interactive terrain

The [development plan](DEVELOPMENT_PLAN.md#m7--interactive-terrain-week-12) lists the M7 steps and table rules. ADR-036 to ADR-042 in the [decision log](DECISIONS.md) record the decisions.

## M7.1 doors in a saved fight

The [door rules](../crates/combat-core/src/skirmish/combat/doors.rs) run inside the existing [combat command transaction](M5_COMBAT.md#routes). A change updates movement and sight in one revision. The [door controls](#m72-door-controls) send these commands from the Combat screen.

| Command kind | Additional fields | Rule |
| --- | --- | --- |
| `useDoor` | `combatantId`, `doorId`, `open` | The current creature opens or closes a door that borders its space, on the same level. |
| `setDoor` | `doorId`, `state` | The DM sets any door to `open`, `closed` or `locked` at no cost. |

- `doorId` is the ID of a door edge in the fight's map. Both commands need active play. Pausing blocks them.
- The first `useDoor` each turn spends the creature's free object interaction. Another one spends its action. With neither left it is rejected. The interaction returns at the start of the creature's next turn.
- Using a door costs no movement. Walk to the door, open it, then send another walk with the remaining movement.
- `useDoor` cannot open a locked door. The DM unlocks it with `setDoor` and `closed`, or opens it directly.
- A door cannot close or lock while a creature wider than one square stands across the doorway.
- Setting a door to its current state is rejected. An unknown door, or the ID of a wall, returns 404. Other rejections return 422.
- Conditions do not block door use. The DM decides whether a stunned or restrained creature can act.

### What the API returns

- `document` is the captured map with the current door states, so the board, routes and targeting previews agree. The library map and the captured copy never change.
- `lockedDoors` lists locked doors by ID. The map format shows them as `closed`.
- Each turn in `order` has an `interaction` flag beside `action`.
- A `useDoor` receipt and log entry include `{"kind":"doorUsed","actionSpent":false}`. `setDoor` has no outcome.

### Saved state

The fight stores only the doors that differ from the captured map, up to 128. Returning a door to its original state frees its place. Fights saved before M7 reopen with their authored doors and an available interaction. No migration is needed.

Run `cargo test --locked -p combat-core door` and the [API tests](../crates/server/tests/library/doors.rs) with `cargo test --locked -p server --test library doors`. Add `-- --include-ignored` and `DATABASE_URL` for the saved-fight test.

## M7.3 breakable objects and floors

The [breakage rules](../crates/combat-core/src/skirmish/combat/breakage.rs) use the same transaction and revision as doors. All five commands are DM rulings. They need active play, ignore distance and turn order, and cost a creature nothing. Use the [destruction controls](#m74-destruction-controls) to send them.

| Command kind | Additional fields | Rule |
| --- | --- | --- |
| `setObjectHp` | `objectId`, `currentHp`, `maximumHp` | Give a standing door, wall or prop 1–99,999 HP, or correct it. |
| `damageObject` | `objectId`, `amount` | Apply final damage to an object with HP. It breaks at zero. |
| `breakObject` | `objectId` | Break it directly, with or without HP. |
| `collapseFloor` | `cells` | Remove the floor from 1–256 different squares. |
| `landCreature` | `combatantId`, `destination`, `damage` | Put down a creature that lost its floor. `damage` is final and may be 0. |

- `objectId` is the ID of a wall, door or prop in the fight's map. Crates and tables are both props. An unknown ID, or a wall the map already shows as broken, returns 404. Other rejections return 422.
- A broken door or wall no longer blocks movement or sight. A broken prop leaves walkable floor. Door commands reject a broken door.
- A prop falls when any of its squares collapses. A wall or door falls when neither side has a floor. It stays up while one side does.
- Stair and ramp landings cannot collapse, and at least one square must remain. Floors above and below a collapsed square stay.
- A creature is unsupported when any square of its space has no floor. It cannot walk or fly until it lands. Turns and other commands continue, and areas skip it unless they reach a square it still stands on.
- A landing needs free floor for the whole space, on any level. It spends no movement. Nothing falls, lands or takes damage automatically.
- There is no repair command. A broken object or collapsed square stays that way for the fight.

### What the API returns for terrain

- `document` leaves out collapsed squares, starts on them, broken doors and props, and everything that fell. It stays a valid map. A broken wall with a floor stays as `broken`. An edge whose own square collapsed is listed from its other side.
- `terrain.objectHp` lists standing objects with HP. `terrain.collapsed` lists lost squares. `terrain.unsupported` lists creatures that still have to land.
- `terrain.brokenEdges` and `terrain.brokenProps` keep the removed items as authored, so a screen can draw debris and name them in the log.
- `damageObject` returns `{"kind":"objectDamaged","remainingHp":6}`. `collapseFloor` returns `{"kind":"floorCollapsed","unsupported":[]}` with the creatures that just lost their floor. Breaking an object with a [linked floor](#m75-linked-supports) returns `triggeredCollapse` instead. The other commands have no outcome.

### Saved terrain

The fight stores up to 128 objects that have HP or are broken, and up to 256 collapsed squares. Fallen objects are worked out from the squares. A fight reopens with creatures still unsupported, but only over squares that collapsed in it. Older fights reopen unchanged. No migration is needed.

Run `cargo test --locked -p combat-core breakage` and the [API tests](../crates/server/tests/library/breakage.rs) with `cargo test --locked -p server --test library breakage`. Add `-- --include-ignored` and `DATABASE_URL` for the saved-fight test.

## M7.2 door controls

Open a [saved fight](M5_COMBAT.md#run-a-fight) on a map with a door. The **Doors** panel is below the board.

1. Click a door on the map or choose it in the **Door** list. Without a choice, the panel offers the door beside the current creature. A new turn clears the choice. The board outlines the chosen door and labels locked ones. The panel always gives the state in words.
2. The first button lets the current creature open or close the door. The text beside it says whether this uses the free interaction or the action, or why it is unavailable. Then continue moving with **Confirm walk**.
3. **DM open**, **DM close**, **DM lock** and **DM unlock** change any door at no cost. A door with a wide creature in the doorway cannot close.
4. The details panel shows each creature's **Free interaction** as available or used. The combat log names each door and says when an action was spent.

The panel stays open beside **Ruler & areas**, and a door change refreshes the preview. While targeting is open, clicks on the map aim the template and never pick a door. An open door is clickable at its sill, so the squares behind it stay reachable. After a change in another tab, the fight refreshes and the command is not repeated.

Run `npm --prefix apps/web run test:e2e -- doors.spec.ts` with the [disposable library](../README.md#local-dm-library) and `VTT_EXPECT_LIBRARY=1`.

## M7.4 destruction controls

Open **Terrain & destruction** above the board. Changes apply only to this fight. The server must confirm each change before the board, HP and combat log update. Objects and floors cannot be repaired.

### Object HP

1. Select a door, wall, table or crate by its position. Check the highlighted edge or footprint and its current HP. The separate **Doors** panel still handles ordinary door actions.
2. Fill both HP fields with **HP preset** or enter your own values. Choose **Set object HP** to save. HP is optional. The door, wall and bridge support shortcuts fill in 20, 50 and 30 respectively. A support is an existing object the DM designates for that purpose. A floor span itself has no HP. Use a [collapse link](#m75-linked-supports) to make the span fall when its support breaks.
3. For objects with HP, enter final damage. The optional type and save selectors are DM aids. The panel blocks poison, psychic and effects requiring saves other than Strength or Dexterity. The object fails those two saves. Only the final amount reaches the server. A lethal hit and **Break object** both require confirmation.
4. Inspect **Broken or fallen objects** to see the losses by name and location. Broken walls use the broken wall model. Broken doors and props leave wood fragments on surviving floors.

The size presets fill fixed HP. The dice are a reference for the DM.

| Size | Fragile | Resilient |
| --- | --- | --- |
| Tiny | 2 (1d4) | 5 (2d4) |
| Small | 3 (1d6) | 10 (3d6) |
| Medium | 4 (1d8) | 18 (4d8) |
| Large | 5 (1d10) | 27 (5d10) |

### Collapse and landing

1. Close targeting and choose **Preview collapse**. Click squares on the map, choose them in the list, or focus the board and use arrows and Enter. Brackets change level. Toggle a square again to remove it. Escape cancels the preview.
2. Review the crosses, coordinates, objects that will fall and creatures that will lose support. A wall or door with a floor on either side stays. Losing either half of a table drops it. Losing any part of a creature’s footprint requires a landing. Stairs, ramps and the last remaining square are protected.
3. Choose **Confirm collapse** and approve the permanent change. Dismissing the confirmation keeps the preview. A different accepted revision clears it, including when a stale tab refreshes. No command is automatically retried.
4. Each unsupported creature has a **Pending falls** entry even after reloading. Pick a free landing on any floor and enter final damage, including zero. Choose **Land creature**. Turns may continue while a fall is pending. That creature cannot walk or fly until it lands. Leave enough landing space for large creatures before confirming a collapse.

For a stacked-floor check, put one creature at (8, 3) on the Lantern Tavern balcony and another directly below. Preview only the balcony square. Verify only the upper creature is listed. Confirm, reload, land on a free ground square and check the damage in the log. Reopen the original map to verify it is unchanged.

Run the [browser tests](../apps/web/tests/terrain.spec.ts) with `VTT_EXPECT_LIBRARY=1 npm --prefix apps/web run test:e2e -- terrain.spec.ts doors.spec.ts targeting.spec.ts` against the [disposable library](../README.md#local-dm-library).

## M7.5 linked supports

A link makes one standing object support a group of existing floor squares. The link belongs to this fight and is visible only in the local DM tools. It does not create new floor or change a map template.

### Run a collapsing bridge

1. In **Terrain & destruction**, choose a door, wall, crate or table beside the span. If desired, use **Bridge support · 30 HP** or a size preset and press **Set object HP**. A support with no HP can still be broken by DM ruling.
2. Choose **Link floor to object**. Select the squares that should fall. Review the preview and press **Save collapse link**. Nothing moves. The link survives a reload. An object with a link is marked **Linked** in the list.
3. Select the support to review the marked squares and anyone currently at risk. **Edit collapse link** replaces the selection. **Unlink floor** removes the link without damaging anything.
4. Apply final damage or use **Break object**. A nonlethal hit leaves the link intact. Confirming a lethal hit or a direct break drops every linked square and consumes the link in one revision. The log names the object, dropped squares and newly unsupported creatures.
5. Resolve each fall under **Pending falls**. Choose landings and damage separately. Reopening the fight before any landing preserves the prompts.

### Bounds and replay

- Each of up to eight supports can have one link. A fight can reserve up to 64 distinct squares across its links. Together with existing gaps these count toward the 256-square collapse limit. At least one floor must remain.
- Linked squares cannot overlap or include stair or ramp landings. Even the combined loss of every linked square must leave each linked support standing. A prop needs every square underneath it. An edge needs one of its two sides. This prevents self-dependencies and cycles.
- The only trigger is a direct break, and the only automatic effect is one floor collapse. Objects falling with that floor never fire a second link. Unlink a support before a manual collapse would cut through its reservation or leave it unsupported.
- The active DM sends `setBreakTrigger` with an `objectId` and `cells`. An empty list clears an existing link. The optional `terrain.breakTriggers` list is absent when empty. A firing `damageObject` or `breakObject` returns `triggeredCollapse` with `cells` and newly `unsupported` IDs. The same request ID returns the recorded outcome on retry. Older fights default to no links.
- [Rust rules](../crates/combat-core/src/skirmish/combat/breakage.rs), [PostgreSQL restart coverage](../crates/server/tests/library/breakage.rs) and [browser checks](../apps/web/tests/terrain.spec.ts) cover both direct and lethal breaks, persistence, stale requests, retries and single-command resolution.
