import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { defaultPose } from '../src/engine/cameraPose'
import { lanternTavern } from '../../../shared/lantern-tavern'
import type { CharacterProfile, MapCell, MapTemplate, MoveAccepted, MoveRange, SavedProfile, SavedTemplate,
  SkirmishView, StartSkirmish } from '../../../shared/protocol'
import { project } from './tavern-view'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const map = (page: Page) => page.getByRole('application')
const placement = (page: Page) => page.getByRole('status', { name: 'Placement' })
const placed = (page: Page) => page.getByRole('region', { name: 'Skirmish roster' }).getByRole('listitem')
const creatures = (page: Page) => page.getByRole('region', { name: 'Creatures', exact: true }).getByRole('listitem')

test('a disabled editor explains itself and never starts a skirmish', async ({ page }) => {
  let calls = 0
  await page.route('**/api/v1/editor-session', route => route.fulfill({ status: 404 }))
  await page.route(/\/api\/v1\/(skirmishes|map-templates|profiles)/, route => { calls++; return route.abort() })
  await page.goto('/battlefield/skirmish')
  await expect(page.getByText(/needs the local editor API/)).toBeVisible()
  await expect(button(page, 'Reconnect')).toBeEnabled()
  expect(calls).toBe(0)
})

test.describe('with saved maps and profiles', () => {
  test.skip(process.env.VTT_EXPECT_LIBRARY !== '1', 'requires isolated PostgreSQL')
  // The API keeps one skirmish at a time.
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(90_000)

  type Request = { url: string; method: string; body?: object; revision?: number }
  /** Uses the page's own local session. */
  function api<T>(page: Page, request: Request): Promise<T> {
    return page.evaluate(async ({ url, method, body, revision, moduleUrl }) => {
      const { localEditor }: typeof import('../src/services/localEditor') = await import(moduleUrl)
      const send = await localEditor()
      if (!send) throw new Error('Local editor is disabled')
      return await send(url, method, body, revision) as T
    }, { ...request, moduleUrl: '/src/services/localEditor.ts' })
  }
  const profile = (name: string, change: Partial<CharacterProfile>): CharacterProfile => ({
    schemaVersion: 1, name, kind: 'player', emblem: 'hawk', sizeCells: 1, armorClass: 14, maxHp: 20,
    speeds: { walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0 }, modifiers: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
    abilities: [], resistances: [], notes: 'private', aurora: '', obsidian: '', ...change,
  })
  async function seed(page: Page, document: MapTemplate = lanternTavern) {
    const tag = randomUUID().slice(0, 8)
    await page.goto('/')
    const save = <T>(url: string, body: object) => api<T>(page, { url, method: 'POST', body })
    return {
      tag,
      map: await save<SavedTemplate>('/api/v1/map-templates', { ...document, name: 'Hall ' + tag }),
      hero: await save<SavedProfile>('/api/v1/profiles', profile('Hero ' + tag, {})),
      ogre: await save<SavedProfile>('/api/v1/profiles', profile('Ogre ' + tag, { kind: 'enemy', emblem: 'stag', sizeCells: 2,
        speeds: { walk: 40, fly: 0, swim: 0, climb: 0, burrow: 0 } })),
    }
  }
  type Seed = Awaited<ReturnType<typeof seed>>
  async function openSetup(page: Page, s: Seed) {
    await page.goto('/battlefield/skirmish')
    await page.getByRole('button', { name: new RegExp('^Hall ' + s.tag) }).click()
    await expect(page.getByRole('heading', { name: 'Hall ' + s.tag })).toBeVisible()
    await page.getByLabel('Find a creature').fill(s.tag)
  }
  async function brush(page: Page, name: string, s: Seed) {
    await page.getByRole('button', { name: new RegExp(name + ' ' + s.tag) }).first().click()
    await expect(page.getByRole('region', { name: 'Skirmish roster' })).toContainText(name + ' ' + s.tag)
  }
  async function click(page: Page, cell: MapCell, dx = 0, dy = 0) {
    // Labels load together with the floor, so a visible one means the board accepts clicks.
    await expect(page.locator('.token-label').first()).toBeVisible()
    const position = await project(map(page), { ...defaultPose(lanternTavern.mapData.width), level: 0 }, cell, dx, dy)
    await map(page).click({ position })
  }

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

  test('places creatures at full size, starts, reopens after a reload and reports a replacement', async ({ page, context }) => {
    const s = await seed(page)
    const [hero, ogre] = ['Hero ' + s.tag, 'Ogre ' + s.tag]
    await openSetup(page, s)
    await expect(button(page, 'Start skirmish')).toHaveAttribute('aria-disabled', 'true')

    await brush(page, 'Ogre', s)
    await click(page, { x: 1, y: 8, z: 0 })
    await expect(placed(page)).toHaveText([new RegExp(ogre + 'Enemy · Ground \\(1, 8\\)')])
    // Any square of a wide creature belongs to it.
    await brush(page, 'Hero', s)
    await click(page, { x: 2, y: 9, z: 0 })
    await expect(placed(page)).toHaveCount(1)
    await expect(placed(page).getByRole('button').first()).toHaveAttribute('aria-pressed', 'true')

    // The same setup works from the keyboard. (2, 2) holds a crate.
    await map(page).focus()
    await page.mouse.move(0, 0)
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowUp')
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft')
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown']) await page.keyboard.press(key)
    await expect(placement(page)).toHaveText(hero + ' needs clear floor under its whole space.')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('alert')).toContainText('needs clear floor')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect(placed(page)).toHaveText([new RegExp(ogre), new RegExp(hero + ' 1'), new RegExp(hero + ' 2')])
    await button(page, 'Remove ' + hero + ' 2').click()
    await expect(page.getByRole('heading', { name: 'Placed · 2' })).toBeFocused()

    await button(page, 'Start skirmish').click()
    await expect(creatures(page)).toHaveCount(2)
    await expect(page.getByRole('heading', { name: 'Hall ' + s.tag })).toBeFocused()
    await expect(creatures(page).nth(0)).toContainText('Enemy · 2 × 2')
    await expect(creatures(page).nth(0)).toContainText('40 of 40 ft left')
    await expect(page.locator('body')).not.toContainText('private')
    await click(page, { x: 2, y: 9, z: 0 })
    await expect(creatures(page).nth(0).getByRole('button')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('status', { name: 'Tile' })).toContainText(ogre)

    let starts = 0
    page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/skirmishes')) starts++ })
    await page.reload()
    await expect(creatures(page)).toHaveCount(2)
    expect(starts).toBe(0)

    // Another tab starts over. The first keeps its last view until it asks again.
    const other = await context.newPage()
    await openSetup(other, s)
    await brush(other, 'Hero', s)
    await click(other, { x: 1, y: 8, z: 0 })
    await button(other, 'Start skirmish').click()
    await expect(creatures(other)).toHaveCount(1)
    await button(page, 'Refresh').click()
    await expect(page.getByRole('alert')).toHaveText('The last skirmish ended or was replaced.')
    await expect(page.getByRole('heading', { name: 'Choose a saved map' }).or(placement(page))).toBeVisible()

    // Leaving for a new setup keeps the current skirmish until the DM confirms.
    await button(other, 'Set up another').click()
    await button(other, 'Back to current skirmish').click()
    await expect(creatures(other)).toHaveCount(1)
  })

  test('a changed profile keeps the placements and never starts with old stats', async ({ page }) => {
    const s = await seed(page)
    await openSetup(page, s)
    await brush(page, 'Hero', s)
    await click(page, { x: 1, y: 8, z: 0 })
    await click(page, { x: 2, y: 9, z: 0 })
    await expect(placed(page)).toHaveCount(2)
    await api(page, { url: '/api/v1/profiles/' + s.hero.id, method: 'PUT', revision: 1,
      body: profile('Hero ' + s.tag, { sizeCells: 2 }) })
    await button(page, 'Start skirmish').click()
    await expect(page.getByRole('alert')).toContainText('A profile changed.')
    await button(page, 'Reload and keep placements').click()
    // Both are 2 × 2 now, so they overlap and cannot start.
    await expect(page.getByText('Does not fit here')).toHaveCount(2)
    await expect(button(page, 'Start skirmish')).toHaveAttribute('aria-disabled', 'true')
    await button(page, 'Remove Hero ' + s.tag + ' 2').click()
    await button(page, 'Start skirmish').click()
    await expect(creatures(page)).toContainText('Player · 2 × 2')
  })

  test('a wall inside a wide space is refused by the server and marked', async ({ page }) => {
    const s = await seed(page, { ...lanternTavern, mapData: { ...lanternTavern.mapData, edges: [...lanternTavern.mapData.edges,
      { id: randomUUID(), at: { x: 1, y: 8, z: 0 }, side: 'positiveX', kind: 'wall', state: 'intact' }] } })
    await openSetup(page, s)
    await brush(page, 'Ogre', s)
    await click(page, { x: 1, y: 8, z: 0 }, -0.3, 0.3)
    await expect(placed(page)).toHaveCount(1)
    await button(page, 'Start skirmish').click()
    await expect(page.getByRole('alert')).toContainText('Ogre ' + s.tag + ' does not fit there.')
    await expect(placed(page)).toContainText('Does not fit here')
    await expect(button(page, 'Start skirmish')).toHaveAttribute('aria-disabled', 'true')
  })

  test('setup fits a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 820 })
    const s = await seed(page)
    await openSetup(page, s)
    await brush(page, 'Hero', s)
    await click(page, { x: 1, y: 8, z: 0 })
    await expect(placed(page)).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await button(page, 'Start skirmish').click()
    await expect(creatures(page)).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  })
})
