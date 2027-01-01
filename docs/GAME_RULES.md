# Game rules and encounter contract

## Scope and edition
This is an implementation specification for a flexible tactical tool, not a reproduction of a rulebook. Select a D&D rules edition/profile and table preferences per campaign before automating edition-specific interactions. MVP defaults below are provisional, table-configurable where practical. The DM has explicit override commands with reason and audit trail. Use only licensed/SRD content where redistribution is authorized; do not import copyrighted rulebooks or stat blocks wholesale.

## Grid, distance and movement
- Square grid, each cell 5 ft; integer elevation ticks = 5 ft. Negative elevations possible within map bounds.
- Medium/Small occupy 1x1 cells by default; Large 2x2, Huge 3x3, Gargantuan 4x4 or configured. Occupancy/height must allow the full footprint; support exceptions via DM.
- In [M4](M4_MOVEMENT.md), horizontal diagonals cost 5 ft. Both orthogonal routes around a corner must be open for the entire footprint. Stairs and ramps cost 5 ft per horizontal square traveled, or 10 ft per current flight up or down. Optional alternating 5/10 and Euclidean variants later. For alternating cost carry parity across split movement in a turn and include it in pathfinding state; no corner clipping through blocking edges.
- A walking or flying creature may pass through an ally’s space but may not end its move in any occupied space. Every square of a larger footprint counts. Enemies block entry, and an enemy beside a corner blocks the diagonal past it. Passing an ally costs nothing extra.
- Normal cardinals cost 5 ft. Difficult terrain multiplies entry cost (default 2x); validate positive costs. Mode and temporary modifiers affect cost separately.
- Movement paths use a graph of surfaces and edges. Elevation changes require stairs/ramp/ladder or permitted movement type. In the [skirmish](M4_MOVEMENT.md#special-movement), walking and flight use independent allowances. Each horizontal or vertical flight step costs 5 ft. Air can be crossed, but landing requires free floor beneath the entire footprint. Climbing and swimming await map support.
- The server calculates allowable path and cost; player previews are tentative. A successful move spends budget atomically. A forced move or teleport spends neither allowance. A push stops at the last clear square before a blocker, including an ally or drop. Teleport checks the largest coordinate change against the range supplied by the DM. The DM decides whether the destination is known or visible. Both effects require a legal landing.
- Movement can be split across actions. Dash adds the relevant movement allowance; difficult terrain charging still applies. DM override may reposition or modify movement allowing intentional exceptions; record the reason. In [M4](M4_MOVEMENT.md#dm-overrides) the creature must still fit on free floor.
- Combat distance is the largest coordinate change, including height, times 5 ft (ADR-030). It is separate from path cost. Measure between the nearest cells of the two footprints.

## Initiative and turns
1. DM creates encounter and assigns combatants, visibility and owners.
2. Initiative can be rolled server-side or entered manually (roll formula/profile configurable). Sort descending, stable tie-break by DM order or ID; ties are editable.
3. Start round 1, active combatant first. Allow explicit pause/resume and end.
4. At start of a creature's turn refresh movement/action/bonus and reaction timing according to profile (initial default reaction refreshes at own turn start). Resolve start-of-turn effects and prompt DM.
5. During turn, move, attack, cast, interact, use configured action resources. Reactions may occur outside the actor's own turn; DM may permit interruptions.
6. End turn resolves end triggers, advances to next eligible participant and increments round at wrap. Addition/removal/skip must preserve a valid active ID; do not automatically skip all defeated participants without DM/profile approval.
7. DM may reorder, skip or edit resources; log change. No circular turn advancement when zero participants.

## Combat health and actions

The [M3 practice panel](M3_PROFILES.md#practice) accepts a DM-adjudicated final amount. It tracks only instance HP, clamps at zero and leaves reusable definitions intact. [Saved combat](M5_COMBAT.md#hit-points) accepts final damage, healing and temporary HP replacement during active play. Health adjustments do not spend actions. Zero HP flags the creature for the DM and preserves its turn. For [typed hits](M5_COMBAT.md#typed-damage-and-outcomes), Rust groups damage by type and applies immunity first, then resistance with rounding down, then vulnerability. Manual final damage bypasses these modifiers. DM decisions at zero HP survive reload and clear on healing above zero. The [local DM API](M5_COMBAT.md#dice-and-dm-edits) supports server rolls. Death saves remain manual.

- Current HP clamped 0..max; temporary HP tracked separately; new temporary HP doesn't stack by default (DM can select replacement).
- Damage entries have amount and type; resolve resistances, vulnerabilities, immunity once per type and chosen profile, round down when relevant. Apply final damage to temp HP first then current HP. Healing restores up to max, never temp HP.
- Attack definition: name, ability tags, reach/range, applicable resources, attack modifier, damage components. Server may roll dice (injected RNG for tests); DM can enter result, override cover or apply manual damage. Skill checks and saving throws can be manual.
- At 0 HP flag unconscious/defeated state for DM adjudication; death saves are tracked manually by MVP. Do not silently delete tokens.
- Advantage/disadvantage, critical hits and individual class features should follow selected profile; default MVP asks DM for contested/situational mechanics rather than over-automating.
- Store attack/cast request, confirmed results and effects distinctly. All random outcomes and manual overrides are logged.

## Targeting and cover
- The [M6 ruler](M6_TARGETING.md#m63-ruler-and-areas) uses the nearest footprint cells including elevation, checks one captured ability range and reports suggested cover. Out-of-range and fully covered targets stay visible to the DM. Separate long range comes later.
- AoE: sphere, cone, line, cube, cylinder, single target; A cell is affected when its center is inside the shape, and a creature when any of its cells is affected (ADR-031). Define shape origin/direction once, apply shared geometry to preview and server. Cylinders come after M6. Include target elevation. DM may correct eligible targets.
- Walls/closed doors may block vision and attacks. Use logical obstacle edges/volumes, not mesh pixels. Cover may produce a suggested category; DM confirms exact effect.
- Player sees only permitted targets; no hidden tokens highlighted or returned through result counts or rejected command hints.
- Spell definitions include range, shape, duration, concentration, effect list, resource type and notes. Use homebrew/authorized data, not a complete proprietary spell database.

## Conditions and effect lifecycle
A condition instance has stable ID, source ID (optional), target ID, definition ID, applied revision, expiry trigger, stack policy, typed modifiers and visibility. Triggers: immediate, at target/source start or end, round count, manual, concentration broken. Track remaining boundaries (not ambiguous real-world wall time). Resolve removals deterministically; define same-tick order. Example definitions:
| Condition | MVP behavior |
| --- | --- |
| Grappled | Speed zero; DM adjudicates source, escape and forced movement |
| Prone | UI reminder for attack modifiers and movement; configurable stand cost |
| Poisoned | UI reminder of roll disadvantage |
| Stunned | UI warning/action restriction; movement zero consistent with profile |
| Burning (custom) | Typed damage prompt on configured boundary |
| Concentrating | Link effect IDs; remove linked effects when ended |
The [M6 saved condition rules](M6_TARGETING.md#m64-saved-conditions) automate expiry, concentration links and zero walking and flying speed for grappled and stunned (ADR-033). Other conditions are reminders. The table above includes possible future automation. The DM still adjudicates actions, damage and checks. Each effect counts a single chosen boundary, including skipped turns. Round counts advance when initiative wraps. A linked effect ends with its caster’s concentration. A creature may have one concentration root at a time.
Do not assume all effects stack. Concentration loss prompts DM when a check is required; selecting new concentration ends prior linked effects according to profile. Support manual remove/edit and custom durations, source tags and notes.

## Terrain interaction engine
A creature opens or closes one bordering door on its turn as a free object interaction. Another one costs its action. The DM can change or lock any door at no cost. The DM can also break objects, collapse floors and place creatures that lose their floor. The [M7 rules](M7_TERRAIN.md) and ADR-036 to ADR-042 define the details. The [HP presets](M7_TERRAIN.md#object-hp) fill optional values for the DM. The panel treats poison and psychic damage as ineffective, treats Strength and Dexterity saves as failures and ignores effects requiring other saves. The API takes final damage only. An optional [support link](M7_TERRAIN.md#m75-linked-supports) drops the assigned floor when a direct hit reduces the support to zero HP or the DM breaks it. Falling objects do not trigger additional effects. The DM decides each creature's landing and damage. The rest of this section includes possible future automation.

Object states use explicit definitions: door closed/open/locked/destroyed; bridge intact/collapsed; barrel intact/broken. Object HP, movement edges, visibility and assets are independent of creature HP. Interactions validated by permissions, range and state. When object changes state:
1. Apply typed state transition; update surface/edge graph and collision/visibility.
2. Mark path/vision caches invalid and identify newly unsupported occupants.
3. Resolve falling/hazard prompts or DM actions; don't infer damage just from mesh animation.
4. Persist and broadcast filtered events.
Trigger list: enter surface, interact, object reaches zero HP, turn/round boundary, manual. Effect list: change object state, reveal, damage/heal, apply effect, spawn, toggle edge/surface. Limit cascade depth and detect repeated events. No arbitrary user code. DM approval for destructive changes when rules uncertain.

## Visibility and overrides
DM view is full; players only own/visible authorized information. Shared party vision is the intended default; the M8.1 internal projection starts with an empty per-member reveal set for safety. See [the role matrix](M8_MULTIPLAYER.md#m81--roles-ownership-and-visibility). Spectator is no-write. Unauthorized commands fail without revealing secrets. DM can measure from any token, edit HP, teleport, toggle condition/turn, reveal or override. An override includes actor, reason, old/new values and revision as authorized audit data.
Undo initially: DM may revert only most recent safe mutation if no dependent actions occurred, through a new audited compensating mutation or snapshot restore; never erase event history. Full branching history later.

## Test fixtures
- A 30-ft creature walks 10 ft then 20 ft; next move rejected without mutation.
- A 5-ft difficult entry costs 10 ft; two such cells cost 20 ft.
- Closed door blocks a graph edge; opening enables it without moving tokens.
- Large creature cannot traverse a 1-cell corridor unless a DM-approved special case.
- Two template clones have independent HP and effects.
- A turn-specific condition expires at its configured boundary, not at unrelated turn.
- A spell across two elevations follows configured shape/distance; hidden creature omitted from player preview.
- Two requests with same request_id cause one mutation.
- Stale revision or rejected action preserves state and resources.
