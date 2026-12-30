# M3 · Character profiles

Open **Profiles** from the sidebar. Search the two original examples and select a character to inspect its combat sheet. **Export JSON** downloads only the definition. **Import JSON** checks a local file before opening a separate preview. A failed import keeps the previous selection. These features work without a database.

## Edit and save

Select **New profile**, **Edit copy** on a preview, or **Edit** on a saved profile. Choose the emblem, token width, armor, maximum HP, speeds and modifiers. Add attacks or spells, pick resistances and enter notes. Use **Export JSON** to keep a valid draft offline. Profiles have no automatic browser recovery. Unsaved edits are held in memory.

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
| Defense | Armor class 1–100, maximum HP 1–99,999, distinct damage resistances |
| Ability modifiers | Six signed integers from −30 to +30 |
| Speeds | Walk, fly, climb, swim and burrow, each 0–1,000 feet |
| Attacks and spells | Up to 16 named melee, ranged or spell entries. Range 0–2,000 feet. Attack and damage bonuses −100 to +100. Damage uses 1–100 dice with 4, 6, 8, 10, 12, 20 or 100 sides and a damage type. |
| Notes | Up to 2,000 characters with line breaks, included in exports |
| Aurora and Obsidian | Optional plain reference labels up to 120 characters. The app never opens a path, fetches a URL or imports a vault. |

These are editor bounds for custom data. The definition contains no live health, conditions, credentials or ownership claims. The local DM manages both player and enemy profiles. A player designation describes a character and grants no permissions. Player accounts and invitations belong to M8.

## Acceptance

- M3.1 covers player and enemy round trips, generated file drift, unknown fields, invalid numbers and references, keyboard selection and phone width.
- M3.2 adds editing, revision-checked server storage and recovery from conflicting edits.
- M3.3 creates two instances from a saved revision. Changing one instance’s HP must leave its sibling and the saved definition unchanged.
