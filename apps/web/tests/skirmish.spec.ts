import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { TOP_POLAR, defaultPose } from '../src/engine/cameraPose'
import { lanternTavern } from '../../../shared/lantern-tavern'
import type { CharacterProfile, DisplacementPreview, DisplacementAccepted, ForceIntent, TeleportIntent, MapCell, MapTemplate, MoveAccepted, MovePreview, MoveRange, SavedProfile, SavedTemplate,
  SkirmishView, StartSkirmish } from '../../../shared/protocol'
import { project, watchWalker } from './tavern-view'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const map = (page: Page) => page.getByRole('application')
const placement = (page: Page) => page.getByRole('status', { name: 'Placement' })
const placed = (page: Page) => page.getByRole('region', { name: 'Skirmish roster' }).getByRole('listitem')
const budget = (page: Page) => page.getByRole('status', { name: 'Remaining movement' })
const ruler = (page: Page) => page.getByRole('status', { name: 'Path ruler' })
const lastMove = (page: Page) => page.getByRole('status', { name: 'Last move' })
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
    await expect(budget(page)).toHaveText('40 ft left for ' + ogre)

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

  /** Starts through the API, then opens the screen as a reloaded tab would. */
  async function begin(page: Page, s: Seed, spots: [SavedProfile, MapCell][]) {
    const body: StartSkirmish = { expectedRevision: s.map.revision,
      combatants: spots.map(([p, at]) => ({ profileId: p.id, profileRevision: p.revision, at })) }
    const view = await api<SkirmishView>(page, { url: '/api/v1/map-templates/' + s.map.id + '/skirmishes', method: 'POST', body })
    await resume(page, view)
    return view
  }
  async function resume(page: Page, view: SkirmishView) {
    await page.goto('/')
    await page.evaluate(id => sessionStorage.setItem('vtt.skirmish', id), view.id)
    await page.goto('/battlefield/skirmish')
    await expect(creatures(page)).toHaveCount(view.combatants.length)
    await expect(page.locator('.token-label').first()).toBeVisible()
  }
  const choose = (page: Page, index: number) => creatures(page).nth(index).getByRole('button').click()
  async function press(page: Page, ...keys: string[]) {
    for (const key of keys) await page.keyboard.press(key)
  }
  /** Aims from Ground (8, 8) to Balcony (8, 3). */
  async function aimBalcony(page: Page) {
    await map(page).focus()
    await press(page, ']', ']', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp')
  }
  const foot = { x: 8, y: 8, z: 0 }
  const landing = { x: 8, y: 6, z: 1 }

  test('the DM can preview and apply a push, teleport and flight with separate allowances', async ({ page }) => {
    const s = await seed(page)
    const flyer = await api<SavedProfile>(page, { url: '/api/v1/profiles', method: 'POST',
      body: profile('Swift ' + s.tag, { speeds: { walk: 30, fly: 40, swim: 0, climb: 0, burrow: 0 } }) })
    const view = await begin(page, s, [[flyer, at(1, 8)], [s.hero, at(4, 8)]])
    const root = '/api/v1/skirmishes/' + view.id
    const base = root + '/combatants/' + view.combatants[0].id
    const post = <T>(suffix: string, body: object, revision: number) =>
      api<T>(page, { url: base + suffix, method: 'POST', body, revision })
    const push: ForceIntent = { dx: 1, dy: 0, distanceFeet: 20 }
    const measured = await post<DisplacementPreview>('/force/preview', push, 1)
    expect(measured.result).toEqual({ path: [at(1, 8), at(2, 8), at(3, 8)], distanceFeet: 10, stoppedEarly: true })
    const pushed = await post<DisplacementAccepted>('/force', push, 1)
    expect(pushed.result).toEqual(measured.result)
    const jump: TeleportIntent = { destination: at(8, 3, 2), rangeFeet: 25 }
    const target = await post<DisplacementPreview>('/teleport/preview', jump, 2)
    const jumped = await post<DisplacementAccepted>('/teleport', jump, 2)
    expect(jumped.result).toEqual(target.result)
    expect(jumped.combatants[0]).toMatchObject({ position: jump.destination, remainingFeet: 30, remainingFlightFeet: 40 })
    const range = await api<MoveRange>(page, { url: base + '/flight/range', method: 'GET' })
    const destination = at(8, 3)
    const preview = await post<MovePreview>('/flight/preview', { destination }, 3)
    const last = preview.path[preview.path.length - 1]
    expect(range.reachable).toContainEqual(last)
    expect(preview.path.some(p => range.passing.some(c => c.cell.z === p.cell.z &&
      c.cell.x === p.cell.x && c.cell.y === p.cell.y))).toBe(true)
    const landed = await post<MoveAccepted>('/flight/move', { destination }, 3)
    expect(landed.path).toEqual(preview.path)
    expect(landed.combatants[0]).toMatchObject({ position: destination, remainingFeet: 30,
      remainingFlightFeet: 40 - last.costFeet })
    expect(landed.combatants[1]).toEqual(view.combatants[1])
    const current = await api<SkirmishView>(page, { url: root, method: 'GET' })
    expect(current).toMatchObject({ revision: 4, combatants: landed.combatants, overrides: [] })
    await resume(page, current)
    await expect(page.locator('.token-label', { hasText: flyer.document.name })).toHaveAttribute('data-cell', '8,3,0')
  })

  test('a creature walks past an ally on the stairs, and a second tab catches up', async ({ page, context }) => {
    const s = await seed(page)
    const [first, second] = ['Hero ' + s.tag + ' 1', 'Hero ' + s.tag + ' 2']
    const view = await begin(page, s, [[s.hero, foot], [s.hero, landing]])
    const other = await context.newPage()
    await resume(other, view)
    await choose(other, 1)
    await expect(budget(other)).toHaveText('30 ft left for ' + second)

    await expect(ruler(page)).toHaveText('Choose a creature on the map or in the list.')
    await choose(page, 0)
    await expect(budget(page)).toHaveText('30 ft left for ' + first)
    await map(page).focus()
    await press(page, ']', 'ArrowUp', 'ArrowUp')
    await expect(ruler(page)).toHaveText(first + ' can pass through ' + second + ' at Landing (8, 6) at 5 ft but cannot stop there.')
    await press(page, ']', 'ArrowUp', 'ArrowUp', 'ArrowUp')
    await expect(ruler(page)).toHaveText('Balcony (8, 3) at 10 ft costs 25 ft. 5 ft left after moving.')
    await expect(page.getByRole('list', { name: 'Route' })).toContainText('Landing (8, 6) at 5 ft · passing through')
    await press(page, 'Enter')
    await expect(button(page, 'Confirm move · 25 ft')).toHaveAttribute('aria-disabled', 'false')
    await press(page, 'Escape')
    await expect(button(page, 'Choose a tile to move')).toHaveAttribute('aria-disabled', 'true')
    // Showing every floor keeps the whole walk on screen.
    await button(page, 'All floors').click()
    const spots = await watchWalker(page, view.combatants[0].id)
    await map(page).focus()
    await press(page, 'Enter')
    await expect(button(page, 'Confirm move · 25 ft')).toHaveAttribute('aria-disabled', 'false')
    await press(page, 'Enter')
    await expect(lastMove(page)).toHaveText('Moved 25 ft. ' + first + ' is at Balcony (8, 3) at 10 ft with 5 ft left.')
    await expect(budget(page)).toHaveText('5 ft left for ' + first)
    await expect(creatures(page).nth(1)).toContainText('30 of 30 ft left')
    await expect(page.locator('.token-label', { hasText: first })).toHaveAttribute('data-cell', '8,3,2')
    await expect.poll(async () => (await spots()).length).toBeGreaterThan(5)

    // The other tab still shows revision 1. Measuring a route there reveals the change and spends nothing.
    await map(other).focus()
    await press(other, 'ArrowLeft', ']', ']', 'ArrowRight', 'ArrowUp', 'ArrowUp')
    await expect(other.getByRole('alert')).toHaveText('The skirmish changed in another tab. Showing the latest positions.')
    await expect(creatures(other).nth(0)).toContainText('5 of 30 ft left')
    await expect(creatures(other).nth(1)).toContainText('30 of 30 ft left')

    // Split movement spends the rest.
    await press(page, 'ArrowRight', 'Enter')
    await button(page, 'Confirm move · 5 ft').click()
    await expect(budget(page)).toHaveText('0 ft left for ' + first)
    await page.reload()
    await expect(creatures(page).nth(0)).toContainText('Balcony (9, 3) at 10 ft')
    await expect(creatures(page).nth(0)).toContainText('0 of 30 ft left')
  })

  test('an enemy blocks the stairs', async ({ page }) => {
    const s = await seed(page)
    await begin(page, s, [[s.ogre, { x: 1, y: 7, z: 0 }], [s.hero, landing]])
    await choose(page, 0)
    await map(page).focus()
    await press(page, ...Array(7).fill('ArrowRight'), ']', 'ArrowUp')
    await expect(ruler(page)).toHaveText('Hero ' + s.tag + ' is in the way at Landing (8, 6) at 5 ft.')
    await press(page, ']', 'ArrowUp', 'ArrowUp', 'ArrowUp')
    await expect(ruler(page)).toHaveText('Balcony (8, 3) at 10 ft cannot be reached with 40 ft left.')
    await press(page, 'Enter')
    await expect(button(page, 'Choose a tile to move')).toHaveAttribute('aria-disabled', 'true')
  })

  test('a large creature can step onto a tile it already covers', async ({ page }) => {
    const s = await seed(page)
    const ogre = 'Ogre ' + s.tag
    await begin(page, s, [[s.ogre, { x: 1, y: 7, z: 0 }], [s.hero, { x: 5, y: 7, z: 0 }]])
    await button(page, 'Top-down view').click()
    const top = { yaw: 0, polar: TOP_POLAR, level: 0 }
    const clickTop = async (cell: MapCell) => map(page).click({ position: await project(map(page), top, cell) })
    // Picking any of its squares selects it. Picking one again measures a move there.
    await clickTop({ x: 2, y: 8, z: 0 })
    await expect(budget(page)).toHaveText('40 ft left for ' + ogre)
    await clickTop({ x: 2, y: 7, z: 0 })
    await expect(ruler(page)).toHaveText('Ground (2, 7) costs 5 ft. 35 ft left after moving.')
    await button(page, 'Confirm move · 5 ft').click()
    await expect(lastMove(page)).toHaveText('Moved 5 ft. ' + ogre + ' is at Ground (2, 7) with 35 ft left.')
    // Its far side would overlap the hero, although the chosen tile itself is free.
    await clickTop({ x: 4, y: 7, z: 0 })
    await expect(ruler(page)).toHaveText('Hero ' + s.tag + ' is in the way at Ground (4, 7).')
    // Picking someone else switches creature instead of choosing a destination.
    await clickTop({ x: 5, y: 7, z: 0 })
    await expect(budget(page)).toHaveText('30 ft left for Hero ' + s.tag)
  })

  test('a lost reply never spends movement twice', async ({ page }) => {
    const s = await seed(page)
    const name = 'Hero ' + s.tag
    await begin(page, s, [[s.hero, foot]])
    await choose(page, 0)
    let reaches = false
    await page.route('**/move', async route => {
      if (reaches) {
        // Playwright leaves out this browser header, and the local editor refuses requests without it.
        const reply = await route.fetch({ headers: { ...route.request().headers(), 'sec-fetch-site': 'same-origin' } })
        expect(reply.status()).toBe(200)
      }
      await route.abort()
    })
    await aimBalcony(page)
    await press(page, 'Enter')
    await button(page, 'Confirm move · 25 ft').click()
    await expect(page.getByRole('alert')).toHaveText('The move was not confirmed and no movement was spent. '
      + name + ' is at Ground (8, 8) with 30 ft left.')
    // The same choice is still valid, so it can be sent again.
    reaches = true
    await button(page, 'Confirm move · 25 ft').click()
    await expect(page.getByRole('alert')).toHaveText('The reply was lost. ' + name + ' is at Balcony (8, 3) at 10 ft with 5 ft left.')
    await expect(budget(page)).toHaveText('5 ft left for ' + name)
  })

  const panel = (page: Page, name: string) => page.getByRole('form', { name: 'DM override for ' + name })
  const log = (page: Page) => page.getByRole('region', { name: 'Override log' }).getByRole('listitem')
  const reason = (page: Page) => page.getByLabel('Reason, kept in the log')

  test('a DM override needs a reason, ignores reach and is logged', async ({ page, context }) => {
    const s = await seed(page)
    const [hero, ogre] = ['Hero ' + s.tag, 'Ogre ' + s.tag]
    const view = await begin(page, s, [[s.hero, landing], [s.ogre, { x: 1, y: 7, z: 0 }]])
    const other = await context.newPage()
    await resume(other, view)
    await choose(other, 0)
    await expect(budget(other)).toHaveText('30 ft left for ' + hero)
    await expect(button(page, 'DM override')).toHaveCount(0)
    await expect(log(page)).toHaveCount(0)

    // The ogre is too wide for the stairs, so no normal move gets it up there.
    await choose(page, 1)
    await button(page, 'DM override').click()
    await expect(ruler(page)).toHaveText('Choose any free tile. Distance, walls and enemies on the way do not matter.')
    await expect(button(page, 'Choose a free tile')).toHaveAttribute('aria-disabled', 'true')
    await map(page).focus()
    await press(page, ...Array(7).fill('ArrowRight'), ']', 'ArrowUp')
    await expect(ruler(page)).toHaveText(hero + ' is in the way at Landing (8, 6) at 5 ft.')
    await press(page, 'Enter')
    await expect(button(page, 'Choose a free tile')).toHaveAttribute('aria-disabled', 'true')
    await press(page, ']', 'ArrowRight', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp')
    await expect(ruler(page)).toHaveText('Put ' + ogre + ' at Balcony (9, 2) at 10 ft. No movement is spent.')
    // The keyboard goes from the tile to the reason, and nothing is sent without one.
    await press(page, 'Enter')
    await expect(button(page, 'Give a reason')).toHaveAttribute('aria-disabled', 'true')
    await press(page, 'Enter')
    await expect(reason(page)).toBeFocused()
    await page.keyboard.type('Lifted by a spell')
    await expect(button(page, 'Place at Balcony (9, 2) at 10 ft')).toHaveAttribute('aria-disabled', 'false')
    await press(page, 'Enter')
    await expect(lastMove(page)).toHaveText('Override logged. ' + ogre + ' is at Balcony (9, 2) at 10 ft with 40 ft left.')
    await expect(button(page, 'DM override')).toBeFocused()
    await expect(panel(page, ogre)).toHaveCount(0)
    await expect(log(page)).toHaveText([ogre + 'Ground (1, 7) → Balcony (9, 2) at 10 ftLifted by a spell'])
    await expect(page.locator('.token-label', { hasText: ogre })).toHaveAttribute('data-cell', '9,2,2')

    // Another tab made its choice before the override. It is refused, then shows the log.
    await button(other, 'DM override').click()
    await other.getByLabel('Movement left').check()
    await other.getByLabel(/^Feet left/).fill('60')
    await reason(other).fill('Dash')
    await button(other, 'Set to 60 ft').click()
    await expect(other.getByRole('alert')).toHaveText('This override was rejected because the skirmish had already changed. '
      + hero + ' is at Landing (8, 6) at 5 ft with 30 ft left.')
    await expect(log(other)).toHaveCount(1)
    // The form keeps what was typed, so it can be sent again.
    await button(other, 'Set to 60 ft').click()
    await expect(budget(other)).toHaveText('60 ft left for ' + hero)
    await expect(log(other)).toHaveCount(2)
    await expect(log(other).first()).toHaveText(hero + 'Movement left 30 → 60 ftDash')

    // Normal movement works again from the new state, and a reload keeps the log.
    await page.reload()
    await expect(log(page)).toHaveCount(2)
    await expect(creatures(page).nth(0)).toContainText('60 of 30 ft left')
  })

  test('an override that is refused or lost never counts twice', async ({ page }) => {
    // A wall runs through (1, 8). The browser does not check walls inside a wide space, so Rust refuses it.
    const s = await seed(page, { ...lanternTavern, mapData: { ...lanternTavern.mapData, edges: [...lanternTavern.mapData.edges,
      { id: randomUUID(), at: { x: 1, y: 8, z: 0 }, side: 'positiveX', kind: 'wall', state: 'intact' }] } })
    const hero = 'Hero ' + s.tag
    await begin(page, s, [[s.ogre, { x: 3, y: 7, z: 0 }], [s.hero, foot]])
    await choose(page, 0)
    await button(page, 'DM override').click()
    await map(page).focus()
    await press(page, 'ArrowLeft', 'ArrowLeft', 'ArrowDown', 'Enter')
    await reason(page).fill('Shoved')
    await button(page, 'Place at Ground (1, 8)').click()
    await expect(page.getByRole('alert')).toHaveText('Override rejected. The creature does not fit on the floor there.')
    await expect(reason(page)).toHaveValue('Shoved')
    await expect(creatures(page).nth(0)).toContainText('Ground (3, 7)')
    await expect(log(page)).toHaveCount(0)

    await choose(page, 1)
    await button(page, 'DM override').click()
    await page.getByLabel('Movement left').check()
    await expect(ruler(page)).toHaveText('Set how far ' + hero + ' can still move.')
    const feet = page.getByLabel(/^Feet left/)
    for (const value of ['', '30', '1001', '-5', '7.5']) {
      await feet.fill(value)
      await expect(button(page, 'Enter a new amount')).toHaveAttribute('aria-disabled', 'true')
    }
    await feet.fill('45')
    await reason(page).fill('Haste')
    let reaches = false
    await page.route('**/override', async route => {
      if (reaches) {
        // Playwright leaves out this browser header, and the local editor refuses requests without it.
        const reply = await route.fetch({ headers: { ...route.request().headers(), 'sec-fetch-site': 'same-origin' } })
        expect(reply.status()).toBe(200)
      }
      await route.abort()
    })
    await button(page, 'Set to 45 ft').click()
    await expect(page.getByRole('alert')).toHaveText('The override was not confirmed and nothing changed. '
      + hero + ' is at Ground (8, 8) with 30 ft left.')
    await expect(log(page)).toHaveCount(0)
    reaches = true
    await button(page, 'Set to 45 ft').click()
    await expect(page.getByRole('alert')).toHaveText('The reply was lost. ' + hero + ' is at Ground (8, 8) with 45 ft left.')
    await expect(log(page)).toHaveCount(1)
    await expect(button(page, 'Enter a new amount')).toHaveAttribute('aria-disabled', 'true')
  })

  const at = (x: number, y: number, z = 0) => ({ x, y, z })
  const flight = (page: Page) => page.getByRole('status', { name: 'Remaining flight' })
  const mode = (page: Page, name: string) => page.getByRole('radio', { name, exact: true })
  const reach = (page: Page) => page.getByLabel(/^Teleport range/)
  const shove = (page: Page) => page.getByLabel(/^Push distance/)
  const flyer = (page: Page, s: Seed) => api<SavedProfile>(page, { url: '/api/v1/profiles', method: 'POST',
    body: profile('Swift ' + s.tag, { speeds: { walk: 30, fly: 40, swim: 0, climb: 0, burrow: 0 } }) })
  const latest = (page: Page, view: SkirmishView) => api<SkirmishView>(page, { url: '/api/v1/skirmishes/' + view.id, method: 'GET' })
  const label = (page: Page, name: string) => page.locator('.token-label', { hasText: name })
  /** Every command that could change the skirmish. Previews are left out. */
  function commands(page: Page, only = '') {
    const sent: { to: string; body: unknown; revision: string }[] = []
    page.on('request', r => {
      const found = /\/combatants\/[^/]+(\/(?:move|flight\/move|teleport|force|override))$/.exec(r.url())
      if (found && r.url().includes(only)) sent.push({ to: found[1], body: r.postDataJSON(), revision: r.headers()['if-match'] })
    })
    return sent
  }
  /** Logs one override first, so later commands can be shown to leave the log alone. */
  async function beginLogged(page: Page, s: Seed, spots: [SavedProfile, MapCell][]) {
    const body: StartSkirmish = { expectedRevision: s.map.revision,
      combatants: spots.map(([p, cell]) => ({ profileId: p.id, profileRevision: p.revision, at: cell })) }
    const view = await api<SkirmishView>(page, { url: '/api/v1/map-templates/' + s.map.id + '/skirmishes', method: 'POST', body })
    await api(page, { url: '/api/v1/skirmishes/' + view.id + '/combatants/' + view.combatants[0].id + '/override', method: 'POST',
      revision: 1, body: { change: { kind: 'movement', remainingFeet: 25 }, reason: 'Tired' } })
    const logged = await latest(page, view)
    await resume(page, logged)
    await expect(log(page)).toHaveCount(1)
    return logged
  }

  test('a push shows where it really stops and spends nothing', async ({ page }) => {
    const s = await seed(page)
    const [first, second] = ['Hero ' + s.tag + ' 1', 'Hero ' + s.tag + ' 2']
    const view = await beginLogged(page, s, [[s.hero, at(1, 8)], [s.hero, at(4, 8)], [s.hero, at(0, 9)]])
    const sent = commands(page)
    await choose(page, 0)
    await expect(flight(page)).toHaveText('Cannot fly')
    await expect(page.getByRole('radio', { name: /^Fly/ })).toBeDisabled()

    // Keyboard only: arrow through the modes, then through the directions.
    await mode(page, 'Walk').focus()
    await press(page, 'ArrowRight', 'ArrowRight')
    await expect(mode(page, 'Push')).toBeChecked()
    await expect(button(page, 'Choose a direction')).toHaveAttribute('aria-disabled', 'true')
    await shove(page).fill('7')
    await mode(page, 'North').focus()
    await press(page, 'Space', 'ArrowRight', 'ArrowRight', 'ArrowRight')
    await expect(mode(page, 'East')).toBeChecked()
    await expect(button(page, 'Enter a distance in steps of 5 ft')).toHaveAttribute('aria-disabled', 'true')
    await shove(page).fill('20')
    const short = first + ' is pushed 10 ft to Ground (3, 8). It stops early, because the way is blocked before 20 ft. No movement is spent.'
    await expect(ruler(page)).toHaveText(short)

    // Cancelling, a new mode and a new creature each drop the preview.
    await button(page, 'Cancel').click()
    await expect(ruler(page)).toHaveText('Choose the direction and distance ' + first + ' is pushed.')
    await mode(page, 'East').check()
    await expect(ruler(page)).toHaveText(short)
    await mode(page, 'Teleport').check()
    await mode(page, 'Push').check()
    await expect(mode(page, 'East')).not.toBeChecked()
    await mode(page, 'East').check()
    await expect(ruler(page)).toHaveText(short)
    await choose(page, 2)
    await expect(button(page, 'Choose a direction')).toHaveAttribute('aria-disabled', 'true')

    // The outer wall blocks the very first step.
    await mode(page, 'South').check()
    await expect(page.getByRole('alert')).toHaveText('The first square of the push is blocked.')
    await expect(ruler(page)).toHaveText('Hero ' + s.tag + ' 3 stays where it is.')
    await expect(button(page, 'Choose another direction')).toHaveAttribute('aria-disabled', 'true')
    await choose(page, 0)
    await mode(page, 'East').check()
    await expect(ruler(page)).toHaveText(short)
    expect(sent).toEqual([])

    const spots = await watchWalker(page, view.combatants[0].id)
    await button(page, 'Confirm push · 10 ft').focus()
    await press(page, 'Enter')
    await expect(lastMove(page)).toHaveText('Pushed 10 ft, then stopped early. ' + first + ' is at Ground (3, 8) with 25 ft left.')
    await expect(label(page, first)).toHaveAttribute('data-cell', '3,8,0')
    await expect.poll(async () => (await spots()).length).toBeGreaterThan(3)
    expect(sent).toEqual([{ to: '/force', body: { dx: 1, dy: 0, distanceFeet: 20 }, revision: '"2"' }])
    // The direction is cleared, so a second press cannot push again.
    await expect(button(page, 'Choose a direction')).toBeFocused()
    await mode(page, 'East').check()
    await expect(page.getByRole('alert')).toHaveText('The first square of the push is blocked.')
    await expect(label(page, second)).toHaveAttribute('data-cell', '4,8,0')

    const now = await latest(page, view)
    expect(now.combatants).toEqual([{ ...view.combatants[0], position: at(3, 8) }, ...view.combatants.slice(1)])
    expect(now.overrides).toEqual(view.overrides)
    await expect(log(page)).toHaveCount(1)
  })

  test('a teleport needs enough range and clear floor, then appears at once', async ({ page }) => {
    const s = await seed(page)
    const name = 'Hero ' + s.tag
    const view = await beginLogged(page, s, [[s.hero, at(8, 8)]])
    const sent = commands(page)
    await choose(page, 0)
    await mode(page, 'Teleport').check()
    await expect(button(page, 'Enter a range in feet')).toHaveAttribute('aria-disabled', 'true')
    for (const value of ['0', '1001', '7.5']) {
      await reach(page).fill(value)
      await expect(button(page, 'Enter a range in feet')).toHaveAttribute('aria-disabled', 'true')
    }
    await reach(page).fill('24')
    await expect(button(page, 'Choose where to teleport')).toHaveAttribute('aria-disabled', 'true')

    // (8, 7) is the gap under the stairs.
    await map(page).focus()
    await press(page, 'ArrowUp', 'Enter')
    await expect(ruler(page)).toHaveText('Ground (8, 7) has no clear floor to stand on.')
    await expect(button(page, 'Choose another tile')).toHaveAttribute('aria-disabled', 'true')
    await press(page, 'Enter', 'Escape', ']', ']', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'Enter')
    await expect(page.getByRole('alert')).toHaveText('That square is beyond the teleport range.')
    await expect(button(page, 'Choose another tile')).toHaveAttribute('aria-disabled', 'true')
    await reach(page).fill('25')
    await expect(ruler(page)).toHaveText(name + ' appears at Balcony (8, 3) at 10 ft, 25 ft away. No movement is spent.')
    await expect(page.getByRole('alert')).toHaveCount(0)

    await button(page, 'All floors').click()
    await map(page).focus()
    await press(page, 'Escape')
    await expect(button(page, 'Choose where to teleport')).toHaveAttribute('aria-disabled', 'true')
    await press(page, 'Enter')
    await expect(button(page, 'Confirm teleport · 25 ft')).toHaveAttribute('aria-disabled', 'false')
    expect(sent).toEqual([])
    const spots = await watchWalker(page, view.combatants[0].id)
    await expect.poll(async () => (await spots()).length).toBe(1)
    await press(page, 'Enter')
    await expect(lastMove(page)).toHaveText('Teleported 25 ft. ' + name + ' is at Balcony (8, 3) at 10 ft with 25 ft left.')
    await expect(label(page, name)).toHaveAttribute('data-cell', '8,3,2')
    await expect.poll(async () => (await spots()).length).toBe(2)
    await page.waitForTimeout(300)
    expect(await spots()).toHaveLength(2)
    expect(sent).toEqual([{ to: '/teleport', body: { destination: at(8, 3, 2), rangeFeet: 25 }, revision: '"2"' }])
    const now = await latest(page, view)
    expect(now.combatants).toEqual([{ ...view.combatants[0], position: at(8, 3, 2) }])
    expect(now.overrides).toEqual(view.overrides)
  })

  test('flight crosses open air and keeps its own allowance', async ({ page }) => {
    const s = await seed(page)
    const swift = await flyer(page, s)
    const name = swift.document.name
    const view = await beginLogged(page, s, [[swift, at(6, 4)], [s.hero, at(1, 8)]])
    await choose(page, 0)
    await expect(budget(page)).toHaveText('25 ft left for ' + name)
    await expect(flight(page)).toHaveText('40 ft left')
    await mode(page, 'Fly').check()
    await map(page).focus()
    await press(page, ']')
    await expect(ruler(page)).toHaveText(name + ' can fly through Landing (6, 4) at 5 ft but needs clear floor to land.')
    await press(page, 'Enter')
    await expect(button(page, 'Choose a tile to land on')).toHaveAttribute('aria-disabled', 'true')
    await press(page, 'Escape', ']', 'ArrowRight')
    await expect(ruler(page)).toHaveText('Balcony (7, 4) at 10 ft costs 15 ft of flight. 25 ft left after landing.')
    await expect(page.getByRole('list', { name: 'Route' }).getByRole('listitem')).toHaveText(['Ground (6, 4)0 ft',
      'In the air (6, 4) at 5 ft5 ft', 'In the air (6, 4) at 10 ft10 ft', 'Balcony (7, 4) at 10 ft15 ft'])
    await button(page, 'All floors').click()
    await map(page).focus()
    await press(page, 'Enter')
    await expect(button(page, 'Confirm flight · 15 ft')).toHaveAttribute('aria-disabled', 'false')
    const spots = await watchWalker(page, view.combatants[0].id)
    await press(page, 'Enter')
    await expect(lastMove(page)).toHaveText('Flew 15 ft. ' + name + ' is at Balcony (7, 4) at 10 ft with 25 ft walking and 25 ft flight left.')
    await expect.poll(async () => (await spots()).length).toBeGreaterThan(5)

    // Walking spends from the other allowance, and switching back remembers both.
    await mode(page, 'Walk').check()
    await map(page).focus()
    await press(page, 'ArrowRight', 'Enter')
    await button(page, 'Confirm move · 5 ft').click()
    await expect(budget(page)).toHaveText('20 ft left for ' + name)
    await expect(flight(page)).toHaveText('25 ft left')
    await mode(page, 'Fly').check()
    await map(page).focus()
    await press(page, 'ArrowRight')
    await expect(ruler(page)).toHaveText('Balcony (9, 4) at 10 ft costs 5 ft of flight. 20 ft left after landing.')
    const now = await latest(page, view)
    expect(now.combatants[0]).toMatchObject({ position: at(8, 4, 2), remainingFeet: 20, remainingFlightFeet: 25 })
    expect(now.overrides).toEqual(view.overrides)

    // An override changes walking alone.
    await button(page, 'DM override').click()
    await expect(mode(page, 'Fly')).toHaveCount(0)
    await page.getByLabel('Movement left').check()
    await expect(panel(page, name)).toContainText('This sets walking only.')
    await page.getByLabel(/^Feet left/).fill('50')
    await reason(page).fill('Haste')
    await button(page, 'Set to 50 ft').click()
    await expect(budget(page)).toHaveText('50 ft left for ' + name)
    await expect(flight(page)).toHaveText('25 ft left')
    await expect(creatures(page).nth(0)).toContainText('Flight 25 of 40 ft left')

    // Someone who cannot fly is offered walking instead.
    await choose(page, 1)
    await expect(mode(page, 'Walk')).toBeChecked()
    await expect(flight(page)).toHaveText('Cannot fly')
  })

  test('a wide flyer\'s range and routes pass the browser checks', async ({ page }) => {
    const s = await seed(page)
    const wide = await api<SavedProfile>(page, { url: '/api/v1/profiles', method: 'POST',
      body: profile('Drake ' + s.tag, { sizeCells: 2, speeds: { walk: 30, fly: 120, swim: 0, climb: 0, burrow: 0 } }) })
    const view = await begin(page, s, [[wide, at(4, 7)], [s.hero, at(6, 7)], [s.ogre, at(0, 7)]])
    const checked = await page.evaluate(async ({ view, moduleUrl }) => {
      const { localSkirmishes }: typeof import('../src/features/skirmish/roster') = await import(moduleUrl)
      const client = await localSkirmishes()
      if (!client) throw new Error('Local editor is disabled')
      const who = view.combatants[0].id
      const range = await client.range(view, who, 'fly')
      const high = range.reachable.filter(p => p.cell.z === 2)
      for (const { cell } of [...high, ...range.reachable.filter((_, i) => i % 10 === 0)])
        await client.preview(view, range, who, cell, 'fly')
      return { high: high.length, air: range.passing.length }
    }, { view, moduleUrl: '/src/features/skirmish/roster.ts' })
    expect(checked.high).toBeGreaterThan(0)
    expect(checked.air).toBeGreaterThan(0)
  })

  test('stale, refused and lost special moves are never sent twice', async ({ page }) => {
    const s = await seed(page)
    const swift = await flyer(page, s)
    const name = swift.document.name
    const view = await begin(page, s, [[swift, at(1, 8)], [s.hero, at(10, 8)]])
    const sent = commands(page, view.combatants[0].id)
    const elsewhere = (dx: number, revision: number) => api(page, { url: '/api/v1/skirmishes/' + view.id + '/combatants/'
      + view.combatants[1].id + '/force', method: 'POST', revision, body: { dx, dy: 0, distanceFeet: 5 } })
    await choose(page, 0)
    await mode(page, 'Push').check()
    await shove(page).fill('10')

    // A preview for an old revision reloads and drops the direction.
    await elsewhere(1, 1)
    await mode(page, 'East').check()
    await expect(page.getByRole('alert')).toHaveText('The skirmish changed in another tab. Showing the latest positions.')
    await expect(creatures(page).nth(1)).toContainText('Ground (11, 8)')
    await expect(mode(page, 'East')).not.toBeChecked()
    expect(sent).toHaveLength(0)

    // So does a confirmation.
    await mode(page, 'East').check()
    await expect(button(page, 'Confirm push · 10 ft')).toHaveAttribute('aria-disabled', 'false')
    await elsewhere(-1, 2)
    await button(page, 'Confirm push · 10 ft').click()
    await expect(page.getByRole('alert')).toHaveText('This push was rejected because the skirmish had already changed. '
      + name + ' is at Ground (1, 8) with 30 ft walking and 40 ft flight left.')
    await expect(mode(page, 'East')).not.toBeChecked()
    expect(sent).toHaveLength(1)

    // A refusal keeps everything as it was.
    await page.route('**/force', route => route.fulfill({ status: 422, json: { message: 'Not now.' } }), { times: 1 })
    await mode(page, 'East').check()
    await button(page, 'Confirm push · 10 ft').click()
    await expect(page.getByRole('alert')).toHaveText('Push rejected. Not now.')
    await expect(label(page, name)).toHaveAttribute('data-cell', '1,8,0')
    await expect(button(page, 'Confirm push · 10 ft')).toHaveAttribute('aria-disabled', 'false')

    // A reply lost after the server acted shows the result without replaying it.
    await page.route('**/force', async route => {
      const reply = await route.fetch({ headers: { ...route.request().headers(), 'sec-fetch-site': 'same-origin' } })
      expect(reply.status()).toBe(200)
      await route.abort()
    }, { times: 1 })
    const spots = await watchWalker(page, view.combatants[0].id)
    await expect.poll(async () => (await spots()).length).toBe(1)
    await button(page, 'Confirm push · 10 ft').click()
    await expect(page.getByRole('alert')).toHaveText('The reply was lost. ' + name + ' is at Ground (3, 8) with 30 ft walking and 40 ft flight left.')
    await expect.poll(async () => (await spots()).length).toBe(2)
    await page.waitForTimeout(300)
    expect(await spots()).toHaveLength(2)
    expect(sent).toHaveLength(3)

    // Flight recovers the same way.
    await mode(page, 'Fly').check()
    await map(page).focus()
    await press(page, 'ArrowRight', 'Enter')
    await expect(button(page, 'Confirm flight · 5 ft')).toHaveAttribute('aria-disabled', 'false')
    await page.route('**/flight/move', route => route.abort(), { times: 1 })
    await button(page, 'Confirm flight · 5 ft').click()
    await expect(page.getByRole('alert')).toContainText('The flight was not confirmed and no movement was spent.')
    await elsewhere(1, 4)
    await button(page, 'Confirm flight · 5 ft').click()
    await expect(page.getByRole('alert')).toContainText('This flight was rejected because the skirmish had already changed.')
    await expect(flight(page)).toHaveText('40 ft left')
    expect(sent).toHaveLength(5)
  })

  test('special movement fits a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 820 })
    const s = await seed(page)
    const swift = await flyer(page, s)
    await begin(page, s, [[swift, at(1, 8)]])
    await choose(page, 0)
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
      for (const control of await page.getByRole('region', { name: 'Movement' }).locator('input, button').all()) {
        const box = await control.boundingBox()
        expect(box && box.x >= 0 && box.x + box.width <= 375).toBe(true)
      }
    }
    await mode(page, 'Fly').check()
    await fits()
    await mode(page, 'Teleport').check()
    await fits()
    await mode(page, 'Push').check()
    await shove(page).fill('10')
    await mode(page, 'East').check()
    await expect(button(page, 'Confirm push · 10 ft')).toBeVisible()
    await fits()
    await button(page, 'Confirm push · 10 ft').click()
    await expect(lastMove(page)).toContainText('Pushed 10 ft.')
  })

  test('replacing the skirmish elsewhere ends it here', async ({ page, context }) => {
    const s = await seed(page)
    await begin(page, s, [[s.hero, foot]])
    const other = await context.newPage()
    await other.goto('/')
    await begin(other, s, [[s.hero, foot]])
    await choose(page, 0)
    await expect(page.getByRole('alert')).toHaveText('The last skirmish ended or was replaced.')
    await expect(page.getByRole('heading', { name: 'Choose a saved map' })).toBeVisible()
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
