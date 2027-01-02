# M9 — Ruined Waystation

**Status** · Local automation and restore drill complete. A human encounter and real-device observations are still required before closing M9.

## Run the encounter

Use a disposable [local DM library](../README.md#local-dm-library). For player screens, follow [the guest instructions](../README.md#invite-players-locally) first. Keep both origins on loopback. Use separate local browser contexts or pass the controls around a trusted table. The development editor is accessible to anyone on the host.

Open [Combat](http://127.0.0.1:5173/battlefield/combat), expand **Playtest · Ruined Waystation**, then choose **Start waystation playtest**. Save the combat URL. Each launch creates a map, nine independent example profiles and an active fight. If setup stops, inspect the library before retrying. The individual saves are separate transactions. The lock, support HP and collapse link belong to the encounter copy.

> A shutter slams against the empty tollhouse. Across the ravine a sentry raises a lantern. A second light answers from the watchtower. The bridge cables start to creak.

The party wins if two heroes reach the tower before the end of round four. The defenders win by delaying them. The DM tracks the objective and ends the fight. The five heroes share the sample bow and spell loadout for comparable results. The enemies use the hound profile scaled to one square, with a bow for the archer. These are test statistics. Adjust balance after a human run.

### DM notes

Coordinates are zero-based. Each elevation tick is 5 ft. Use the ground floor unless specified.

| Location | What to do |
| --- | --- |
| West tollhouse | Vale acts first, then Orla, Kest, Bryn and Sable. Assign each hero to a different player. Reveal only the ground and party at first. |
| Locked door east of (5,10) | Walk Vale from (3,10) to (5,10), unlock as DM, open as Vale and move to (6,10). Check 15 ft walking left and one used interaction. |
| Hidden plate at (6,10) | Keep this in the DM notes only. On first entry ask for a DC 13 Dexterity save. Apply prone until the end of that turn on failure. Verify expiry. The app does not sense the plate. |
| Rubble at (6,6) and (6,14) | Broken wall approaches. For this scenario manually charge an extra 5 ft on entry and stop the creature early. The displayed movement budget omits this surcharge. |
| Gate hound at (8,11) | Reveal the token and preview a 5 ft sphere centered on it. For the exercise roll a d20 + 2 against DC 13. Apply 2 damage on success or 4 on failure. The DM decides saves and damage. |
| Bridge at x 9–11, y 9–10 | Warn the group about the cables. Deal 30 final damage to the crate at (8,8). Confirm the six-square collapse and land the sentry at (12,9) with 3 damage if clear. Use another legal square if occupied. |
| Ford at y 18 | A second crossing remains after collapse. The ford guard starts at (12,17). |
| Stairs at (13,10) | Climb to (15,10,1). Reveal the upper floor **and** tower archer at (16,10,1). Check bow range from the west bank. |

The DM handles movement and doors. On a player's turn, spend an action, interrupt the guest socket and resume. Do not reload a guest tab to simulate a socket interruption. Reload loses its in-memory session. Revoke the old seat before issuing a new invitation. Pause, reopen the DM URL and resume before the last round. Confirm the final state survives reload.

## Repeatable checks

Run the [browser tests](../apps/web/tests/waystation.spec.ts) against the local Rust API with PostgreSQL and a built guest page. Install Playwright Chromium and start with an empty test database.

```sh
VTT_EXPECT_LIBRARY=1 VTT_EXPECT_GUEST=1 npm --prefix apps/web run test:e2e -- waystation.spec.ts --workers=1
```

The library case launches the encounter through the UI, then uses the project's client functions to exercise authoritative commands. It forces one short prone effect for deterministic expiry coverage. The guest case uses a separate encounter. Run [five-player acceptance](M8_MULTIPLAYER.md#five-player-acceptance) separately with its own server. Standard CI skips the opt-in scenarios.

### Restore drill

Stop writes and stop the API. Use PostgreSQL clients matching the server major. Set PGHOST, PGPORT, PGUSER and PGDATABASE for the disposable source. Use a fresh database name for each restore and keep backups private. The following Bash commands stop on errors. No existing database is dropped.

```bash
set -euo pipefail
umask 077
: "${PGDATABASE:?Set the disposable source name}"
work=$(mktemp -d)
copy="waystation_restore_$(date +%s)"
pg_dump -Fc --no-owner -f "$work/fight.dump" "$PGDATABASE"
createdb "$copy"
pg_restore --exit-on-error --single-transaction --no-owner --no-privileges -d "$copy" "$work/fight.dump"
snapshot() {
  psql -XAt -v ON_ERROR_STOP=1 -d "$1" -c '
    SELECT to_jsonb(c) FROM saved_combats c ORDER BY id;
    SELECT to_jsonb(e) FROM combat_events e ORDER BY combat_id,revision;
    SELECT to_jsonb(m) FROM map_templates m ORDER BY id;
    SELECT to_jsonb(p) FROM character_profiles p ORDER BY id;'
}
snapshot "$PGDATABASE" > "$work/source"
snapshot "$copy" > "$work/restore"
cmp "$work/source" "$work/restore"
echo "Restored database $copy. Private backup directory $work"
psql -XAt -d "$copy" -c 'SELECT id FROM saved_combats WHERE revision=15'
```

Point DATABASE_URL at the restored copy and restart the editor API. With the revision 15 ID from the library test, run the read-only verification below. The test checks Orla's turn, 15 events, six missing floor cells, a landed sentry and no remaining conditions. Rooms and credentials are process-local. Reissue invitations after restart.

```sh
VTT_EXPECT_LIBRARY=1 VTT_WAYSTATION_RESTORE_ID="${FIGHT_ID:?Set the restored ID}" npm --prefix apps/web run test:e2e -- waystation.spec.ts --workers=1 -g 'Waystation targeting'
```

## Human playtest and release checklist

- [ ] Run a complete encounter with a DM and five people. Record the objective result, rounds, duration and moments when players needed help.
- [ ] Record OS, browser version, physical GPU, display size and input device. Exercise keyboard-only controls, zoom, focus, touch, narrow views and reduced motion. Repeat on a second representative device and browser.
- [ ] Capture browser performance traces while panning, switching levels and collapsing the bridge. Compare frame times and live GPU resources across repeat visits. Profile server CPU, memory and command latency under five-player load.
- [ ] Verify no hidden information appears on player screens, in network activity or in error messages. Confirm one interrupted turn, a revoked seat, save recovery and an ended fight.
- [ ] For each issue record reproduction steps, expected and actual behavior, severity and retest result. Redact credentials, names and private game data.
- [ ] Block release for data loss, permission leaks, crashes or desynchronization. Repeat CI, multiplayer tests and the restore drill after fixes. Remote deployment also needs separate authentication and transport review.

| Device and browser | Scenario or task | Observation | Severity | Fix and retest |
| --- | --- | --- | --- | --- |
| Pending human session | | | | |
