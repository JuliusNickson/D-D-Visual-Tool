# Interactive terrain

The [development plan](DEVELOPMENT_PLAN.md#m7--interactive-terrain-week-12) lists the M7 steps and table rules. ADR-036 to ADR-041 in the [decision log](DECISIONS.md) record the decisions.

## M7.1 doors in a saved fight

The [door rules](../crates/combat-core/src/skirmish/combat/doors.rs) run inside the existing [combat command transaction](M5_COMBAT.md#routes). A change updates movement and sight in one revision. No screen sends these commands yet. M7.2 adds the controls.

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
