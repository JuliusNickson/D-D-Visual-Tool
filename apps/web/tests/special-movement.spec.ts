import { expect, test, type Page, type Route } from '@playwright/test'
import { lanternTavern } from '../../../shared/lantern-tavern'
import type { CombatantView, DisplacementResult, ForceIntent, MapCell, SkirmishView, WalkPoint } from '../../../shared/protocol'
import { watchWalker } from './tavern-view'

// A scripted API makes late replies repeatable and needs no database. The real rules are covered in skirmish.spec.ts.
const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const at = (x: number, y: number, z = 0): MapCell => ({ x, y, z })
const point = (cell: MapCell, costFeet: number): WalkPoint => ({ cell, costFeet })
const swift: CombatantView = { id: uuid(1), name: 'Swift', kind: 'player', emblem: 'hawk', sizeCells: 1, position: at(6, 4),
  speedFeet: 30, remainingFeet: 30, flightSpeedFeet: 40, remainingFlightFeet: 40 }
const hero: CombatantView = { ...swift, id: uuid(2), name: 'Hero', position: at(3, 4), flightSpeedFeet: 0, remainingFlightFeet: 0 }
const climb = [point(at(6, 4), 0), point(at(6, 4, 1), 5), point(at(6, 4, 2), 10), point(at(7, 4, 2), 15)]
const west: DisplacementResult = { path: [at(6, 4), at(5, 4), at(4, 4)], distanceFeet: 10, stoppedEarly: true }
const south: DisplacementResult = { path: [at(6, 4), at(6, 5), at(6, 6), at(6, 7)], distanceFeet: 15, stoppedEarly: false }

const reply = (route: Route, body: { revision: number }) =>
  route.fulfill({ status: 200, json: body, headers: { ETag: '"' + body.revision + '"' } })

async function script(page: Page) {
  const s: { view: SkirmishView; sent: string[]; hold?: (intent: ForceIntent) => Promise<void> } = {
    view: { id: uuid(3), revision: 1, templateId: uuid(4), sourceRevision: 1, document: lanternTavern, combatants: [swift, hero], overrides: [] },
    sent: [],
  }
  const accept = (change: Partial<CombatantView>) => {
    s.view = { ...s.view, revision: s.view.revision + 1, combatants: [{ ...s.view.combatants[0], ...change }, hero] }
    return { revision: s.view.revision, combatants: s.view.combatants }
  }
  await page.route('**/api/v1/editor-session', route => route.fulfill({ body: uuid(9) }))
  await page.route('**/api/v1/skirmishes/**', async route => {
    const request = route.request()
    const what = request.url().split('/combatants/')[1]?.slice(37) ?? ''
    const { revision } = s.view
    const moved = revision > 1
    if (request.method() === 'POST') expect(request.headers()['if-match']).toBe('"' + revision + '"')
    if (what && !what.endsWith('range') && !what.endsWith('preview')) s.sent.push(what)
    const intent: ForceIntent = request.postDataJSON() ?? { dx: 0, dy: 0, distanceFeet: 0 }
    const result = intent.dx ? west : south
    switch (what) {
      case '': return reply(route, s.view)
      case 'range': return reply(route, { revision, reachable: [], passing: [] })
      case 'flight/range': return reply(route, moved ? { revision, reachable: [], passing: [] }
        : { revision, reachable: [climb[3]], passing: climb.slice(1, 3) })
      case 'flight/preview': return reply(route, { revision, path: climb })
      case 'flight/move': return reply(route, { ...accept({ position: at(7, 4, 2), remainingFlightFeet: 25 }), path: climb })
      case 'force/preview':
        await s.hold?.(intent)
        return reply(route, { revision, result })
      case 'force': return reply(route, { ...accept({ position: result.path[result.path.length - 1] }), result })
      default: return route.fulfill({ status: 422, json: { message: 'Not scripted.' } })
    }
  })
  await page.addInitScript(id => sessionStorage.setItem('vtt.skirmish', id), s.view.id)
  await page.goto('/battlefield/skirmish')
  await expect(page.locator('.token-label').first()).toBeVisible()
  await choose(page, 'Swift')
  return s
}

const choose = (page: Page, name: string) => page.getByRole('region', { name: 'Creatures', exact: true }).getByRole('button', { name }).click()
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const radio = (page: Page, name: string) => page.getByRole('radio', { name, exact: true })
const ruler = (page: Page) => page.getByRole('status', { name: 'Path ruler' })
async function press(page: Page, ...keys: string[]) {
  for (const key of keys) await page.keyboard.press(key)
}
async function push(page: Page, direction: string) {
  await radio(page, 'Push').check()
  await page.getByLabel(/^Push distance/).fill('15')
  await radio(page, direction).check()
}
async function fly(page: Page) {
  await radio(page, 'Fly').check()
  await page.getByRole('application').focus()
  await press(page, ']', ']', 'ArrowRight')
  await expect(ruler(page)).toHaveText('Balcony (7, 4) at 10 ft costs 15 ft of flight. 25 ft left after landing.')
  await button(page, 'All floors').click()
  await page.getByRole('application').focus()
  await press(page, 'Enter')
  await expect(button(page, 'Confirm flight · 15 ft')).toHaveAttribute('aria-disabled', 'false')
}

test('a late preview never replaces the current one', async ({ page }) => {
  const s = await script(page)
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  s.hold = intent => intent.dx ? held : Promise.resolve()
  await push(page, 'West')
  await expect(ruler(page)).toHaveText('Checking the push…')
  await expect(button(page, 'Checking…')).toHaveAttribute('aria-disabled', 'true')
  await radio(page, 'South').check()
  const now = 'Swift is pushed 15 ft to Ground (6, 7). No movement is spent.'
  await expect(ruler(page)).toHaveText(now)
  const late = page.waitForResponse(r => r.url().endsWith('/force/preview'))
  release()
  await late
  await page.waitForTimeout(200)
  await expect(ruler(page)).toHaveText(now)

  // Escape on the map cancels the push, and leaving the creature drops it too.
  await page.getByRole('application').focus()
  await press(page, 'Escape')
  await expect(button(page, 'Choose a direction')).toHaveAttribute('aria-disabled', 'true')
  await radio(page, 'West').check()
  await expect(ruler(page)).toContainText('It stops early')
  await choose(page, 'Hero')
  await expect(ruler(page)).toHaveText('Choose the direction and distance Hero is pushed.')
  await expect(page.getByRole('status', { name: 'Remaining flight' })).toHaveText('Cannot fly')
  expect(s.sent).toEqual([])
})

test('a flight follows its accepted path and spends only flight', async ({ page }) => {
  const s = await script(page)
  await fly(page)
  const spots = await watchWalker(page, swift.id)
  await press(page, 'Enter')
  await expect(page.getByRole('status', { name: 'Remaining flight' })).toHaveText('25 ft left')
  await expect(page.getByRole('status', { name: 'Remaining movement' })).toHaveText('30 ft left for Swift')
  await expect.poll(async () => (await spots()).length).toBeGreaterThan(5)
  // It rises straight up before it moves across.
  const [start, next] = await spots()
  expect(next.x).toBe(start.x)
  expect(next.y).toBeLessThan(start.y)
  expect(s.sent).toEqual(['flight/move'])
})

for (const what of ['push', 'flight']) test('reduced motion places a ' + what + ' at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await script(page)
  if (what === 'push') await push(page, 'West')
  else await fly(page)
  const confirm = button(page, what === 'push' ? 'Confirm push · 10 ft' : 'Confirm flight · 15 ft')
  await expect(confirm).toHaveAttribute('aria-disabled', 'false')
  const spots = await watchWalker(page, swift.id)
  await expect.poll(async () => (await spots()).length).toBe(1)
  await confirm.click()
  await expect.poll(async () => (await spots()).length).toBe(2)
  await page.waitForTimeout(300)
  expect(await spots()).toHaveLength(2)
})
