import { expect, test, type Page, type Route } from '@playwright/test'
import type { MapCell, WalkPoint, WalkView } from '../../../shared/protocol'
import { TOP_POLAR } from '../src/engine/cameraPose'
import { project, watchWalker } from './tavern-view'

// A scripted API makes ordering and failures repeatable. Costs are copied from the Rust exercise.
// Rules and real sessions are covered in walking-contract.spec.ts.
const id = '00000000-0000-4000-8000-000000000001'
const at = (x: number, y: number, z: number, costFeet: number): WalkPoint => ({ cell: { x, y, z }, costFeet })
const key = ({ x, y, z }: MapCell) => [x, y, z].join()
const first: WalkView = {
  id, revision: 1, scenario: 'lantern_tavern', position: { x: 8, y: 8, z: 0 }, remainingFeet: 30,
  reachable: [at(8, 3, 0, 30), at(8, 3, 2, 25), at(7, 8, 0, 5), at(9, 8, 0, 5),
    at(8, 6, 1, 10), at(8, 4, 2, 20)],
}
const second: WalkView = {
  ...first, revision: 2, position: { x: 8, y: 3, z: 2 }, remainingFeet: 5, reachable: [at(9, 3, 2, 5)],
}
const routes: Record<string, WalkPoint[]> = {
  '8,3,2': [at(8, 8, 0, 0), at(8, 6, 1, 10), at(8, 4, 2, 20), at(8, 3, 2, 25)],
  '7,8,0': [at(8, 8, 0, 0), at(7, 8, 0, 5)],
  '9,8,0': [at(8, 8, 0, 0), at(9, 8, 0, 5)],
}
const unreachable = 'That destination is unreachable with the remaining movement.'

const reply = (route: Route, status: number, body: object, revision?: number) => route.fulfill({
  status, json: body, headers: revision ? { ETag: '"' + revision + '"' } : {},
})
const refuse = (route: Route, status: number, message: string) =>
  reply(route, status, { code: 'invalid_request', message, issues: [] })

type Script = {
  view: WalkView
  starts: number
  moves: number
  preview?: (route: Route, to: MapCell) => Promise<boolean>
  move?: (route: Route) => Promise<boolean>
}
async function script(page: Page) {
  const s: Script = { view: first, starts: 0, moves: 0 }
  await page.route('**/api/v1/editor-session', route => route.fulfill({ body: id }))
  await page.route('**/api/v1/walks**', async route => {
    s.starts++
    await reply(route, 201, s.view, s.view.revision)
  })
  await page.route('**/api/v1/walks/*', route => reply(route, 200, s.view, s.view.revision))
  await page.route('**/api/v1/walks/*/preview', async route => {
    const to: MapCell = route.request().postDataJSON().destination
    if (await s.preview?.(route, to)) return
    const path = routes[key(to)]
    if (path) await reply(route, 200, { id: s.view.id, revision: s.view.revision, path }, s.view.revision)
    else await refuse(route, 422, unreachable)
  })
  await page.route('**/api/v1/walks/*/move', async route => {
    s.moves++
    if (await s.move?.(route)) return
    s.view = second
    await reply(route, 200, { view: second, path: routes['8,3,2'] }, 2)
  })
  return s
}

const map = (page: Page) => page.getByRole('application')
const ruler = (page: Page) => page.getByRole('status', { name: 'Path ruler' })
const budget = (page: Page) => page.getByRole('status', { name: 'Remaining movement' })
const confirm = (page: Page) => page.getByRole('button', { name: /Confirm move|Choose a tile|Moving/ })
async function begin(page: Page) {
  await page.goto('/battlefield/walk')
  await page.getByRole('button', { name: 'Start walk' }).click()
  await expect(budget(page)).toHaveText('30 ft left')
  await expect(page.locator('.token-label', { hasText: 'Walker' })).toBeVisible()
}
async function press(page: Page, ...keys: string[]) {
  for (const k of keys) await page.keyboard.press(k)
}
async function pressBalconyKeys(page: Page) {
  await map(page).focus()
  await press(page, ']', ']', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'Enter')
}
async function chooseBalcony(page: Page) {
  await pressBalconyKeys(page)
  await expect(confirm(page)).toHaveText('Confirm move · 25 ft')
  await expect(page.getByRole('list', { name: 'Route' }).getByRole('listitem')).toHaveCount(4)
}

test('a disabled editor leaves the tavern usable and never starts a walk', async ({ page }) => {
  let walks = 0
  await page.route('**/api/v1/editor-session', route => route.fulfill({ status: 404 }))
  await page.route('**/api/v1/walks**', route => { walks++; return route.abort() })
  await page.goto('/battlefield/walk')
  await expect(page.getByText('needs the local editor API')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start walk' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Top-down view' }).click()
  await page.getByRole('button', { name: 'Balcony · 10 ft' }).click()
  const canvas = page.locator('canvas')
  await canvas.click({ position: await project(canvas, { yaw: 0, polar: TOP_POLAR, level: 2 }, { x: 8, y: 3, z: 2 }) })
  await expect(page.getByRole('status', { name: 'Selection' })).toHaveText('Selected tile 8, 3, elevation 2')
  expect(walks).toBe(0)
})

test('opening or reloading never starts a walk, and restarting asks first', async ({ page }) => {
  const s = await script(page)
  await page.goto('/battlefield/walk')
  await expect(page.getByRole('button', { name: 'Start walk' })).toBeVisible()
  expect(s.starts).toBe(0)
  await page.getByRole('button', { name: 'Start walk' }).click()
  await expect(budget(page)).toHaveText('30 ft left')
  await page.reload()
  await expect(budget(page)).toHaveText('30 ft left')
  expect(s.starts).toBe(1)
  page.once('dialog', dialog => dialog.dismiss())
  await page.getByRole('button', { name: 'Restart walk' }).click()
  expect(s.starts).toBe(1)
})

test('keyboard only: aim, change floor, choose, cancel and confirm', async ({ page }) => {
  const s = await script(page)
  await begin(page)
  // A mouse resting on the map must not steal the keyboard cursor when the camera moves.
  await page.locator('canvas').hover({ position: { x: 20, y: 20 } })
  await chooseBalcony(page)
  await expect(ruler(page)).toHaveText('Balcony (8, 3) at 10 ft costs 25 ft. 5 ft left after moving.')
  await expect(page.locator('.map-pin')).toHaveText('25 ft')
  await press(page, 'q', 't', 'e')
  await expect(ruler(page)).toContainText('Balcony (8, 3)')

  await press(page, 'Escape')
  await expect(confirm(page)).toHaveText('Choose a tile to move')
  expect(s.moves).toBe(0)
  await expect(budget(page)).toHaveText('30 ft left')

  await press(page, 'Enter')
  await expect(confirm(page)).toHaveText('Confirm move · 25 ft')
  await expect(confirm(page)).toHaveAttribute('aria-disabled', 'false')
  await press(page, 'Enter')
  await expect(budget(page)).toHaveText('5 ft left')
  await expect(page.getByRole('status', { name: 'Last move' })).toHaveText('Moved 25 ft to Balcony (8, 3) at 10 ft. 5 ft left.')
  await expect(page.locator('.token-label', { hasText: 'Walker' })).toHaveAttribute('data-cell', '8,3,2')
  expect(s.moves).toBe(1)
})

test('blocked tiles explain themselves and a rejection keeps position and movement', async ({ page }) => {
  const s = await script(page)
  await begin(page)
  await map(page).focus()
  await press(page, 'ArrowDown')
  await expect(ruler(page)).toHaveText('Ground (8, 9) cannot be reached with 30 ft left.')
  await press(page, 'Enter')
  await expect(page.getByRole('alert')).toHaveText(unreachable)
  await expect(confirm(page)).toHaveAttribute('aria-disabled', 'true')
  await press(page, 'Enter')
  await press(page, ']')
  await press(page, 'Escape')
  await expect(ruler(page)).toHaveText('Landing (8, 9) at 5 ft has no floor to stand on.')
  expect(s.moves).toBe(0)

  // The server can still refuse a measured route.
  s.move = async route => { await refuse(route, 422, unreachable); return true }
  await press(page, '[', 'ArrowUp', 'ArrowLeft', 'Enter')
  await expect(confirm(page)).toHaveAttribute('aria-disabled', 'false')
  await press(page, 'Enter')
  await expect(page.getByRole('alert')).toHaveText('Move rejected. ' + unreachable)
  await expect(budget(page)).toHaveText('30 ft left')
  await expect(page.locator('.token-label', { hasText: 'Walker' })).toHaveAttribute('data-cell', '8,8,0')
})

test('a wrong landing cost keeps the route hidden and confirmation disabled', async ({ page }) => {
  const s = await script(page)
  s.preview = async (route, to) => {
    if (key(to) !== '8,3,2') return false
    const path = routes['8,3,2'].map(p => p.cell.z === 1 ? { ...p, costFeet: 5 } : p)
    await reply(route, 200, { id, revision: 1, path }, 1)
    return true
  }
  await begin(page)
  await pressBalconyKeys(page)
  await expect(page.getByRole('alert')).toHaveText('Unexpected route.')
  await expect(page.getByRole('list', { name: 'Route' })).toHaveCount(0)
  await expect(confirm(page)).toHaveAttribute('aria-disabled', 'true')
  await press(page, 'Enter')
  await expect(budget(page)).toHaveText('30 ft left')
  expect(s.moves).toBe(0)
})

test('a late preview never replaces the ruler for a newer destination', async ({ page }) => {
  const s = await script(page)
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  let late: Promise<void> | undefined
  s.preview = async (route, to) => {
    if (key(to) !== '7,8,0') return false
    late = held.then(() => reply(route, 200, { id, revision: 1, path: routes['7,8,0'] }, 1))
    await late
    return true
  }
  await begin(page)
  await map(page).focus()
  await press(page, 'ArrowLeft')
  await expect(ruler(page)).toContainText('Ground (7, 8) costs 5 ft')
  await expect.poll(() => !!late).toBe(true)
  await press(page, 'ArrowRight', 'ArrowRight')
  const steps = page.getByRole('list', { name: 'Route' }).getByRole('listitem')
  await expect(steps.last()).toHaveText('Ground (9, 8)5 ft')
  const arrived = page.waitForResponse(r => r.url().endsWith('/preview') && r.request().postData()?.includes('"x":7') === true)
  release()
  await (await arrived).finished()
  await expect(steps.last()).toHaveText('Ground (9, 8)5 ft')
  await expect(ruler(page)).toContainText('Ground (9, 8)')
})

test('repeat input sends one move while the reply is pending', async ({ page }) => {
  const s = await script(page)
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  s.move = async () => { await held; return false }
  await begin(page)
  await chooseBalcony(page)
  await press(page, 'Enter', 'Enter', 'Enter')
  await expect(confirm(page)).toHaveText('Moving…')
  await confirm(page).dispatchEvent('click')
  await press(page, 'Escape')
  await expect(budget(page)).toHaveText('30 ft left')
  release()
  await expect(budget(page)).toHaveText('5 ft left')
  expect(s.moves).toBe(1)
})

test('a stale move shows the position confirmed elsewhere', async ({ page }) => {
  const s = await script(page)
  s.move = async route => {
    s.view = second
    await refuse(route, 412, 'The walker moved. Refresh the current position.')
    return true
  }
  await begin(page)
  await chooseBalcony(page)
  await press(page, 'Enter')
  await expect(page.getByRole('alert')).toContainText('rejected because the walker had already moved')
  await expect(budget(page)).toHaveText('5 ft left')
  await expect(confirm(page)).toHaveText('Choose a tile to move')

  expect(s.moves).toBe(1)
})

test('a lost reply reads the current position before allowing a retry', async ({ page }) => {
  const s = await script(page)
  await begin(page)
  // Lost before it was applied: the old state is still true and the DM can retry.
  s.move = async route => { await route.abort(); return true }
  await chooseBalcony(page)
  await press(page, 'Enter')
  await expect(page.getByRole('alert')).toContainText('not confirmed and no movement was spent')
  await expect(budget(page)).toHaveText('30 ft left')

  // Lost after it was applied: show the new state instead of sending again.
  s.move = async route => { s.view = second; await route.abort(); return true }
  await press(page, 'Enter')
  await expect(page.getByRole('alert')).toContainText('The reply was lost. The walker is at Balcony (8, 3)')
  await expect(budget(page)).toHaveText('5 ft left')
  expect(s.moves).toBe(2)
})

test('an unreadable position locks movement until it is checked again', async ({ page }) => {
  const s = await script(page)
  await begin(page)
  await chooseBalcony(page)
  let down = true
  await page.route('**/api/v1/walks/*', route => down ? route.abort() : route.fallback())
  s.move = async route => { await route.abort(); return true }
  await press(page, 'Enter')
  await expect(page.getByRole('alert')).toContainText('Cannot reach')
  await expect(confirm(page)).toHaveAttribute('aria-disabled', 'true')
  await press(page, 'Enter')
  expect(s.moves).toBe(1)
  down = false
  await page.getByRole('button', { name: 'Refresh position' }).click()
  await expect(confirm(page)).toHaveAttribute('aria-disabled', 'false')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('an expired walk offers an explicit restart', async ({ page }) => {
  const s = await script(page)
  await begin(page)
  s.preview = async route => { await refuse(route, 404, 'This walk expired or was replaced.'); return true }
  await map(page).focus()
  await press(page, 'ArrowLeft')
  await expect(page.getByRole('alert')).toHaveText('This walk has ended or was replaced. Start a new one to continue.')
  expect(s.starts).toBe(1)
  s.preview = undefined
  s.view = { ...first, id: id.replace(/1$/, '2') }
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Restart walk' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('status', { name: 'Last move' })).toContainText('Walk started')
  expect(s.starts).toBe(2)
})

test('a phone can tap a tile and confirm without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 })
  const s = await script(page)
  await begin(page)
  await page.getByRole('button', { name: 'Top-down view' }).click()
  await page.getByRole('button', { name: 'Balcony · 10 ft' }).click()
  const canvas = page.locator('canvas')
  const spot = await project(canvas, { yaw: 0, polar: TOP_POLAR, level: 2 }, { x: 8, y: 3, z: 2 })
  await canvas.click({ position: spot })
  await expect(confirm(page)).toHaveText('Confirm move · 25 ft')
  await expect(confirm(page)).toHaveAttribute('aria-disabled', 'false')
  // The cost label sits just above its tile, not in the corner where labels are created.
  // Choosing a tile can rebuild the label, which stays hidden in the corner until its next frame.
  await expect(async () => {
    const label = page.locator('.map-pin')
    const pin = await label.boundingBox()
    const board = await canvas.boundingBox()
    if (!pin || !board) throw new Error('Missing cost label')
    expect(Math.abs(pin.x + pin.width / 2 - board.x - spot.x)).toBeLessThan(3)
    expect(board.y + spot.y - pin.y - pin.height).toBeGreaterThan(0)
    expect(await label.isVisible()).toBe(true)
  }).toPass({ timeout: 5000 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('walk-phone.png'), fullPage: true })
  await confirm(page).click()
  await expect(budget(page)).toHaveText('5 ft left')
  expect(s.moves).toBe(1)
})

test('keyboard aiming starts on the floor selected with the picker', async ({ page }) => {
  const s = await script(page)
  await begin(page)
  await page.getByRole('button', { name: 'Balcony · 10 ft' }).click()
  await map(page).focus()
  await press(page, 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'Enter')
  await expect(ruler(page)).toContainText('Balcony (8, 3) at 10 ft costs 25 ft')
  await expect(confirm(page)).toHaveAttribute('aria-disabled', 'false')
  expect(s.moves).toBe(0)
})

test('a climb stays visible until it reaches the shown floor and never replays', async ({ page }) => {
  await script(page)
  await begin(page)
  await page.getByRole('button', { name: 'Top-down view' }).click()
  // Only the balcony is shown, so the walker starts hidden below it.
  await chooseBalcony(page)
  await expect(page.locator('.token-label', { hasText: 'Walker' })).toBeHidden()
  const canvas = page.locator('canvas')
  const top = { yaw: 0, polar: TOP_POLAR, level: 2 }
  const rise = (await project(canvas, top, { x: 8, y: 8, z: 0 })).y - (await project(canvas, top, { x: 8, y: 3, z: 2 })).y
  const spots = await watchWalker(page)
  await press(page, 'Enter')
  await expect(budget(page)).toHaveText('5 ft left')
  await expect(page.locator('.token-label', { hasText: 'Walker' })).toBeVisible()
  await expect.poll(async () => {
    const seen = (await spots()).map(s => s.y)
    return seen.length ? Math.abs(seen[0] - seen[seen.length - 1] - rise) : Infinity
  }).toBeLessThan(12)

  await page.getByRole('button', { name: 'Ground' }).click()
  await expect(page.locator('.token-label', { hasText: 'Walker' })).toBeHidden()
  const before = (await spots()).length
  await page.getByRole('button', { name: 'Balcony · 10 ft' }).click()
  await expect(page.locator('.token-label', { hasText: 'Walker' })).toBeVisible()
  await page.waitForTimeout(300)
  expect((await spots()).length - before).toBeLessThanOrEqual(1)
})

test('only an accepted move is animated', async ({ page }) => {
  const s = await script(page)
  await begin(page)
  await chooseBalcony(page)
  await page.getByRole('button', { name: 'All floors' }).click()
  await map(page).focus()
  const spots = await watchWalker(page)
  await expect.poll(async () => (await spots()).length).toBe(1)
  s.move = async route => { await refuse(route, 422, unreachable); return true }
  await press(page, 'Enter')
  await expect(page.getByRole('alert')).toContainText('Move rejected')
  await page.waitForTimeout(300)
  expect(await spots()).toHaveLength(1)

  // The server applied this one but its reply was lost. Show the truth without inventing a walk.
  s.move = async route => { s.view = second; await route.abort(); return true }
  await press(page, 'Enter')
  await expect(page.getByRole('alert')).toContainText('The reply was lost')
  await expect.poll(async () => (await spots()).length).toBe(2)
  await page.waitForTimeout(300)
  expect(await spots()).toHaveLength(2)
})

test('a stale move places the walker at once', async ({ page }) => {
  const s = await script(page)
  await begin(page)
  await chooseBalcony(page)
  await page.getByRole('button', { name: 'All floors' }).click()
  await map(page).focus()
  const spots = await watchWalker(page)
  await expect.poll(async () => (await spots()).length).toBe(1)
  s.move = async route => {
    s.view = second
    await refuse(route, 412, 'The walker moved. Refresh the current position.')
    return true
  }
  await press(page, 'Enter')
  await expect(budget(page)).toHaveText('5 ft left')
  await expect.poll(async () => (await spots()).length).toBe(2)
  await page.waitForTimeout(300)
  expect(await spots()).toHaveLength(2)
})

test('a second move confirmed mid-walk continues from the first without a jump', async ({ page }) => {
  const s = await script(page)
  const step = [at(8, 3, 2, 0), at(9, 3, 2, 5)]
  const third: WalkView = { ...second, revision: 3, position: { x: 9, y: 3, z: 2 }, remainingFeet: 0, reachable: [] }
  s.preview = async (route, to) => {
    if (key(to) !== '9,3,2') return false
    await reply(route, 200, { id, revision: 2, path: step }, 2)
    return true
  }
  await begin(page)
  await page.getByRole('button', { name: 'Top-down view' }).click()
  await chooseBalcony(page)
  await page.getByRole('button', { name: 'All floors' }).click()
  await map(page).focus()
  const spots = await watchWalker(page)
  await expect.poll(async () => (await spots()).length).toBe(1)
  await press(page, 'Enter')
  await expect(budget(page)).toHaveText('5 ft left')
  s.move = async route => { s.view = third; await reply(route, 200, { view: third, path: step }, 3); return true }
  await press(page, 'ArrowRight', 'Enter')
  await expect(confirm(page)).toHaveAttribute('aria-disabled', 'false')
  await press(page, 'Enter')
  await expect(budget(page)).toHaveText('0 ft left')

  const canvas = page.locator('canvas')
  const top = { yaw: 0, polar: TOP_POLAR, level: 2 }
  const side = (await project(canvas, top, third.position)).x - (await project(canvas, top, second.position)).x
  await expect.poll(async () => {
    const seen = await spots()
    return Math.abs(seen[seen.length - 1].x - seen[0].x - side)
  }).toBeLessThanOrEqual(1)
  const all = await spots()
  const jumps = all.slice(1).map((p, i) => Math.hypot(p.x - all[i].x, p.y - all[i].y))
  expect(Math.max(...jumps)).toBeLessThan(20)
})

test('reduced motion places the walker at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await script(page)
  await begin(page)
  await chooseBalcony(page)
  await page.getByRole('button', { name: 'All floors' }).click()
  await map(page).focus()
  const spots = await watchWalker(page)
  await expect.poll(async () => (await spots()).length).toBe(1)
  await press(page, 'Enter')
  await expect(budget(page)).toHaveText('5 ft left')
  await expect.poll(async () => (await spots()).length).toBe(2)
  await page.waitForTimeout(300)
  expect(await spots()).toHaveLength(2)
})
