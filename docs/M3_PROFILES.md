# M3 · Character profiles

Open **Profiles** from the sidebar. Search the two original examples and select a character to inspect its combat sheet. **Export JSON** downloads only the definition. **Import JSON** checks a local file before opening a separate preview. A failed import keeps the previous selection. These features work without a database.

## Edit and save

Select **New profile**, **Edit copy** on a preview, or **Edit** on a saved profile. Choose the emblem, token width, armor, maximum HP, speeds and modifiers. Add attacks or spells, select resistances, vulnerabilities and immunities, then enter notes. A type can appear once in each list. [Saved combat](M5_COMBAT.md#typed-damage-and-outcomes) applies immunity first, then resistance and vulnerability for nonimmune types. Older profiles without the two new lists open with those lists empty. Use **Export JSON** to keep a valid draft offline. Profiles have no automatic browser recovery. Unsaved edits are held in memory.

Enable the [local DM library](../README.md#local-dm-library) and save explicitly. **Duplicate** opens a new editable copy. **Save as copy** leaves the original untouched. Names can repeat. A UUID identifies each saved row. After another tab changes the same revision, use **Reload** to discard local work with confirmation or **Save as copy** to preserve it. Delete requires confirmation and a current revision.

## Local API

[Migration 0003](../migrations/0003_character_profiles.sql) adds one table. [Profile routes](../crates/server/src/library/profiles.rs) share the Maps session, same-origin checks, JSON content requirements and no-store response handling. No endpoint accepts an owner from a client. This trusted localhost prototype does not provide multi-user authentication.

| Request | Result |
| --- | --- |
| GET `/api/v1/profiles` | At most 50 summaries and a nullable nextCursor. Pass it as `?cursor=` for the next page. |
| POST `/api/v1/profiles` | Validate a portable definition and return a new ID at revision 1. |
| GET `/api/v1/profiles/{id}` | Return the ID, local DM owner, revision, checked document and quoted revision ETag. |
| PUT or DELETE `/api/v1/profiles/{id}` | Send the last ETag in If-Match. Missing preconditions return 428. Stale writes return 412. PUT increments the revision. DELETE returns 204. |

## Portable version 1

The [Rust definition](../crates/protocol/src/profile/mod.rs) is authoritative. Generate [TypeScript](../shared/protocol.ts) and [examples](../shared/profiles.ts) with `cargo run --locked -p protocol --bin export-contract`. Every field is required. Empty lists and empty reference strings are valid. Unknown fields, paths in references and unsupported versions fail validation. UTF-8 files are capped at 32 KiB before decoding.

| Fields | Values |
| --- | --- |
| Name and kind | 1–80 printable characters, player or enemy |
| Token | Hawk, stag, serpent or wolf emblem, square footprint 1–4 cells per side |
| Defense | Armor class 1–100, maximum HP 1–99,999, distinct types within each defense list |
| Ability modifiers | Six signed integers from −30 to +30 |
| Speeds | Walk, fly, climb, swim and burrow, each 0–1,000 feet |
| Attacks and spells | Up to 16 named melee, ranged or spell entries. Range 0–2,000 feet. Attack and damage bonuses −100 to +100. Damage uses 1–100 dice with 4, 6, 8, 10, 12, 20 or 100 sides and a damage type. |
| Notes | Up to 2,000 characters with line breaks, included in exports |
| Aurora and Obsidian | Optional plain reference labels up to 120 characters. The app never opens a path, fetches a URL or imports a vault. |

These are editor bounds for custom data. The definition contains no live health, conditions, credentials or ownership claims. The local DM manages both player and enemy profiles. A player designation describes a character and grants no permissions. Player accounts and invitations belong to M8.

## Practice

1. Save a copy of **Cinder Hound**. Only a saved profile can start practice.
2. Choose **Start practice** and confirm. The local API takes a snapshot of that revision and creates A and B with distinct IDs and full HP.
3. Enter the final damage amount after adjudicating any resistances. Apply 7 to A. A falls from 24 HP to 17. B stays at 24. The source definition and revision are unchanged.
4. Edit the saved maximum to 31. The existing practice pair still uses 24. **Restart practice** captures the new revision and gives both instances 31 HP.

Rust applies whole damage amounts from 1 to 99,999, stopping at zero. This exercise has no automatic dice rolls, resistance calculation, healing or turns. It runs separately from terrain previews and the live room. The API keeps just one pair in memory per local DM session across tabs. Starting another pair replaces it. Restarting the API clears it.

Reopening the saved profile in the same tab can reconnect using the IDs held in session storage. **Refresh practice** fetches current HP after another tab changes it. If browser storage is blocked the shortcut may be lost. Editing or deleting a source definition leaves the existing server snapshot untouched.

| Request | Semantics |
| --- | --- |
| POST `/api/v1/profiles/{id}/practice` | Send `expectedRevision`. A stale source returns 409 without replacing the active pair. Success returns 201 and a new practice ID plus both combatants. |
| GET `/api/v1/practice/{id}` | Return confirmed HP, source identity and practice revision. A replaced ID returns 404. |
| POST `/api/v1/practice/{id}/damage` | Send `targetId` and `amount` with the practice ETag in If-Match. Competing submissions can succeed only once for a given revision. A stale request returns 412. Refresh before deciding whether to try again. |

Practice requests use the same editor authorization. POST bodies are JSON limited to 1 KiB. Responses omit notes, external references and credentials.

## Acceptance

- M3.1 covers player and enemy round trips, generated file drift, unknown fields, invalid numbers and references, keyboard selection and phone width.
- M3.2 adds editing, revision-checked server storage and recovery from conflicting edits.
- M3.3 creates two instances from a saved revision. Changing one instance’s HP must leave its sibling and the saved definition unchanged.
