import { expect, test, type Page } from '@playwright/test'
import type { MapCell, StartWalk, WalkIntent, WalkPoint } from '../../../shared/protocol'
import { ISO_POLAR, TOP_POLAR, defaultPose, rotateYaw } from '../src/engine/cameraPose'
import { project, watchWalker, width } from './tavern-view'

// These need the real Rust API. Starting an exercise replaces the API process's previous walk,
// so every real walk stays in this file, where tests run one at a time. Use --workers=1 with --repeat-each.
test.skip(process.env.VTT_EXPECT_WALKS !== '1' && process.env.VTT_EXPECT_LIBRARY !== '1',
  'requires a fresh local editor API')

test('the local DM can preview and confirm a tavern route through the Vite proxy', async ({ page }) => {
  await page.goto('/')
  const start: StartWalk = { scenario: 'lantern_tavern' }
  const intent: WalkIntent = { destination: { x: 8, y: 3, z: 2 } }
  const result = await page.evaluate(async ({ start, intent, moduleUrl }) => {
    const { localEditor, record, uuid, LibraryFailure }: typeof import('../src/services/localEditor') =
      await import(moduleUrl)
    const send = await localEditor()
    if (!send) throw new Error('Local editor is disabled')
    const initial = await send('/api/v1/walks', 'POST', start)
    if (!record(initial) || typeof initial.id !== 'string' || !uuid.test(initial.id) ||
        initial.revision !== 1) throw new Error('Invalid start response')
    const url = '/api/v1/walks/' + initial.id
    const preview = await send(url + '/preview', 'POST', intent, initial.revision)
    const unchanged = await send(url)
    const accepted = await send(url + '/move', 'POST', intent, initial.revision)
    let stale = 0
    try {
      await send(url + '/move', 'POST', intent, initial.revision)
    } catch (e) {
      if (!(e instanceof LibraryFailure)) throw e
      stale = e.status
    }
    return { initial, preview, unchanged, accepted, stale, current: await send(url) }
  }, { start, intent, moduleUrl: '/src/services/localEditor.ts' })

  const path: WalkPoint[] = [
    { cell: { x: 8, y: 8, z: 0 }, costFeet: 0 },
    { cell: { x: 8, y: 6, z: 1 }, costFeet: 10 },
    { cell: { x: 8, y: 4, z: 2 }, costFeet: 20 },
    { cell: intent.destination, costFeet: 25 },
  ]
  const id = result.initial.id
  expect(result.initial).toMatchObject({ scenario: start.scenario, position: path[0].cell, remainingFeet: 30 })
  expect(result.initial.reachable).toContainEqual(path[3])
  expect(result.initial.reachable).toContainEqual({ cell: { x: 8, y: 3, z: 0 }, costFeet: 30 })
  expect(result.preview).toEqual({ id, revision: 1, path })
  expect(result.unchanged).toEqual(result.initial)
  expect(result.accepted).toEqual({ path, view: result.current })
  expect(result.stale).toBe(412)
  expect(result.current).toMatchObject({ id, revision: 2, position: intent.destination, remainingFeet: 5 })
})

const ruler = (page: Page) => page.getByRole('status', { name: 'Path ruler' })
const budget = (page: Page) => page.getByRole('status', { name: 'Remaining movement' })
const steps = (page: Page) => page.getByRole('list', { name: 'Route' }).getByRole('listitem')
const LOWER: MapCell = { x: 8, y: 3, z: 0 }
const UPPER: MapCell = { x: 8, y: 3, z: 2 }

async function begin(page: Page) {
  await page.goto('/battlefield/walk')
  await page.getByRole('button', { name: 'Start walk' }).click()
  await expect(budget(page)).toHaveText('30 ft left')
  await expect(page.locator('.token-label', { hasText: 'Walker' })).toBeVisible()
}

for (const { name, polar } of [{ name: 'isometric', polar: ISO_POLAR }, { name: 'top-down', polar: TOP_POLAR }]) {
  test(`${name} ruler agrees with Rust on both floors at (8, 3) through four quarter turns`, async ({ page }) => {
    let moves = 0
    page.on('request', r => { if (r.url().endsWith('/move')) moves++ })
    await begin(page)
    if (name === 'top-down') await page.getByRole('button', { name: 'Top-down view' }).click()
    await expect(page.getByText(`View: ${name}`)).toBeVisible()
    const canvas = page.locator('canvas')
    let yaw = name === 'top-down' ? 0 : defaultPose(width).yaw
    for (let quarter = 0; quarter < 4; quarter++) {
      await page.getByRole('button', { name: 'Ground' }).click()
      await canvas.hover({ position: await project(canvas, { yaw, polar, level: 0 }, LOWER) })
      await expect(ruler(page)).toHaveText('Ground (8, 3) costs 30 ft. 0 ft left after moving.')
      await expect(steps(page)).toHaveCount(7)
      await page.getByRole('button', { name: 'Balcony · 10 ft' }).click()
      await canvas.hover({ position: await project(canvas, { yaw, polar, level: 2 }, UPPER) })
      await expect(ruler(page)).toHaveText('Balcony (8, 3) at 10 ft costs 25 ft. 5 ft left after moving.')
      await expect(steps(page)).toHaveText(['Ground (8, 8)0 ft', 'Landing (8, 6) at 5 ft10 ft', 'Balcony (8, 4) at 10 ft20 ft', 'Balcony (8, 3) at 10 ft25 ft'])
      await expect(page.locator('.map-pin')).toHaveText('25 ft')
      await page.getByRole('button', { name: 'Rotate camera counterclockwise' }).click()
      yaw = rotateYaw(yaw, 1)
    }
    expect(moves).toBe(0)
    await expect(budget(page)).toHaveText('30 ft left')
  })
}

test('a confirmed climb leaves 5 ft, a second step spends it, and another tab recovers', async ({ page, context }) => {
  await begin(page)
  // The tab shortcut is per tab, so copy it to open the same walk twice.
  const id = await page.evaluate(() => sessionStorage.getItem('vtt.walk'))
  const other = await context.newPage()
  await other.addInitScript(id => { if (id) sessionStorage.setItem('vtt.walk', id) }, id)
  await other.goto('/battlefield/walk')
  await expect(budget(other)).toHaveText('30 ft left')

  await page.getByRole('button', { name: 'Top-down view' }).click()
  await page.getByRole('button', { name: 'Balcony · 10 ft' }).click()
  const canvas = page.locator('canvas')
  const top = { yaw: 0, polar: TOP_POLAR, level: 2 }
  await canvas.click({ position: await project(canvas, top, UPPER) })
  await page.screenshot({ path: test.info().outputPath('walk-ruler.png') })
  await page.getByRole('button', { name: 'Confirm move · 25 ft' }).click()
  await expect(budget(page)).toHaveText('5 ft left')
  await expect(page.locator('.token-label', { hasText: 'Walker' })).toHaveAttribute('data-cell', '8,3,2')

  await other.getByRole('application').focus()
  await other.keyboard.press('ArrowLeft')
  await expect(other.getByRole('alert')).toHaveText('The walker moved in another tab. Showing the latest position.')
  await expect(budget(other)).toHaveText('5 ft left')

  await canvas.click({ position: await project(canvas, top, { x: 9, y: 3, z: 2 }) })
  await page.getByRole('button', { name: 'Confirm move · 5 ft' }).click()
  await expect(budget(page)).toHaveText('0 ft left')
  await canvas.hover({ position: await project(canvas, top, UPPER) })
  await expect(ruler(page)).toHaveText('Balcony (8, 3) at 10 ft cannot be reached with 0 ft left.')
})

test('the walker follows the accepted detour and arrives before the next split move', async ({ page }) => {
  test.setTimeout(45_000)
  await begin(page)
  await page.getByRole('button', { name: 'Top-down view' }).click()
  await page.getByRole('button', { name: 'Ground' }).click()
  const canvas = page.locator('canvas')
  const top = { yaw: 0, polar: TOP_POLAR, level: 0 }
  // Stopping at (5, 6) takes the walk around the stairs. A straight glide would stay in column 8.
  const from = await project(canvas, top, { x: 8, y: 8, z: 0 })
  const split = await project(canvas, top, { x: 5, y: 6, z: 0 })
  const end = await project(canvas, top, LOWER)
  const spots = await watchWalker(page)
  // The label sits above the token by a fixed amount. Measure vertical travel from
  // the first frame so the assertion is independent of that offset. Software WebGL
  // can need more than five seconds for the frame-limited walk on a busy machine.
  const expectArrival = (target: typeof from) =>
    expect.poll(async () => {
      const seen = await spots()
      const last = seen.at(-1)
      if (!last) return Infinity
      return Math.max(Math.abs(last.x - target.x), Math.abs((last.y - seen[0].y) - (target.y - from.y)))
    }, { timeout: 12_000, message: 'Walker should finish the accepted route on both axes' }).toBeLessThanOrEqual(1)
  await canvas.click({ position: split })
  await page.getByRole('button', { name: 'Confirm move · 15 ft' }).click()
  await expect(budget(page)).toHaveText('15 ft left')
  await expectArrival(split)
  const first = await spots()
  expect(first.length).toBeGreaterThan(5)
  expect(Math.abs(first[0].x - from.x)).toBeLessThanOrEqual(1)

  await canvas.click({ position: end })
  await page.getByRole('button', { name: 'Confirm move · 15 ft' }).click()
  await expect(budget(page)).toHaveText('0 ft left')
  await expectArrival(end)
  const all = await spots()
  expect(Math.abs(Math.min(...all.map(s => s.x)) - split.x)).toBeLessThanOrEqual(1)
  const jumps = all.slice(1).map((s, i) => Math.hypot(s.x - all[i].x, s.y - all[i].y))
  expect(Math.max(...jumps)).toBeLessThan(20)
})
