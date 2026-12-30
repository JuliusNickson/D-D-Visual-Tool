import { expect, test } from '@playwright/test'
import { lanternTavern } from '../../../shared/lantern-tavern'
import type { MapCell, MoveAccepted, MoveRange, SavedProfile, SavedTemplate, SkirmishView, StartSkirmish } from '../../../shared/protocol'

// Runs the real editor transport against Rust and PostgreSQL before a screen exists.
test.skip(process.env.VTT_EXPECT_LIBRARY !== '1', 'requires isolated PostgreSQL')

test('an ally on the stairs can be passed but not displaced', async ({ page }) => {
  await page.goto('/')
  const run = await page.evaluate(async ({ tavern, moduleUrl }) => {
    const { localEditor, LibraryFailure }: typeof import('../src/services/localEditor') = await import(moduleUrl)
    const send = await localEditor()
    if (!send) throw new Error('The local editor is disabled.')
    const map = await send('/api/v1/map-templates', 'POST', tavern) as SavedTemplate
    const hero = await send('/api/v1/profiles', 'POST', {
      schemaVersion: 1, name: 'Stair test', kind: 'player', emblem: 'hawk', sizeCells: 1, armorClass: 15, maxHp: 20,
      speeds: { walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0 },
      modifiers: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
      abilities: [], resistances: [], notes: '', aurora: '', obsidian: '',
    }) as SavedProfile
    try {
      const put = (at: MapCell) => ({ profileId: hero.id, profileRevision: hero.revision, at })
      const body: StartSkirmish = { expectedRevision: map.revision,
        combatants: [put({ x: 8, y: 8, z: 0 }), put({ x: 8, y: 6, z: 1 })] }
      const view = await send('/api/v1/map-templates/' + map.id + '/skirmishes', 'POST', body) as SkirmishView
      const mover = '/api/v1/skirmishes/' + view.id + '/combatants/' + view.combatants[0].id
      const range = await send(mover + '/range') as MoveRange
      const refused = await send(mover + '/move', 'POST', { destination: { x: 8, y: 6, z: 1 } }, view.revision)
        .then(() => 0, (e: unknown) => e instanceof LibraryFailure ? e.status : -1)
      const moved = await send(mover + '/move', 'POST', { destination: { x: 8, y: 3, z: 2 } }, view.revision) as MoveAccepted
      return { range, refused, moved }
    } finally {
      await send('/api/v1/map-templates/' + map.id, 'DELETE', undefined, map.revision)
      await send('/api/v1/profiles/' + hero.id, 'DELETE', undefined, hero.revision)
    }
  }, { tavern: lanternTavern, moduleUrl: '/src/services/localEditor.ts' })
  expect(run.range.passing).toEqual([{ cell: { x: 8, y: 6, z: 1 }, costFeet: 10 }])
  expect(run.refused).toBe(422)
  expect(run.moved.path.map(p => p.costFeet)).toEqual([0, 10, 20, 25])
  expect(run.moved.combatants.map(c => c.remainingFeet)).toEqual([5, 30])
})
