import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { lanternTavern } from '../../../shared/lantern-tavern'
import { exampleProfiles } from '../../../shared/profiles'
import type { CombatView } from '../../../shared/protocol'
import { TOP_POLAR } from '../src/engine/cameraPose'
import { untouched } from '../src/features/combat/terrain'
import { project } from './tavern-view'

const at = [{ x: 8, y: 8, z: 0 }, { x: 8, y: 3, z: 0 }, { x: 8, y: 3, z: 2 }]
const abilities = [5, 25].map((rangeFt, i) => ({ ...exampleProfiles[0].abilities[0], name: i ? 'Burst' : 'Touch', rangeFt }))
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const measurement = (page: Page) => page.getByRole('status', { name: 'Measurement' })
const endpoint = '**/api/v1/combats/*/targeting'

test('a delayed measurement cannot replace a new template or survive a stale response', async ({ page }) => {
  test.setTimeout(60000)
  await page.setViewportSize({ width: 375, height: 812 })
  const id = randomUUID()
  const ids = at.map(() => randomUUID())
  const view: CombatView = {
    conditions: [], lockedDoors: [], terrain: untouched,
    id, templateId: randomUUID(), revision: 2, sourceRevision: 1, document: lanternTavern,
    round: 1, phase: 'active', current: ids[0],
    combatants: ids.map((id, i) => ({ id, kind: 'player', name: 'Mage', emblem: 'hawk', position: at[i],
      speedFeet: 30, remainingFeet: 30, flightSpeedFeet: 0, remainingFlightFeet: 0, sizeCells: 1 })),
    order: ids.map(combatantId => ({ combatantId, initiative: 8, action: true, bonusAction: true, reaction: true, interaction: true,
      currentHp: 15, maximumHp: 15, temporaryHp: 0, downStatus: null })),
  }
  const headers = { ETag: '"2"' }
  await page.route('**/api/v1/editor-session', route => route.fulfill({ body: randomUUID() }))
  await page.route('**/api/v1/combats/' + id, route => route.fulfill({ headers, json: view }))
  await page.route('**/api/v1/combats/*/history', route => route.fulfill({ headers, json: { revision: 2, events: [
    { revision: 2, at: new Date().toISOString(), command: { kind: 'start' } },
    { revision: 1, at: new Date().toISOString(), command: null },
  ] } }))
  await page.route('**/api/v1/combats/*/abilities', route => route.fulfill({ headers, json: { revision: 2,
    combatants: ids.map(combatantId => ({ combatantId, abilities })) } }))
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  await page.route(endpoint, async route => {
    const { aim } = route.request().postDataJSON()
    expect(route.request().headers()['if-match']).toBe('"2"')
    if (aim.kind === 'line') return route.fulfill({ status: 412, json: { message: 'Stale' } })
    const ruler = aim.kind === 'creature'
    if (ruler) await wait
    await route.fulfill({ headers, json: { revision: 2, distanceFt: ruler ? 25 : 0, cover: 'none', inRange: null,
      cells: ruler ? [at[1]] : at, targets: ruler ? [{ combatantId: ids[1], distanceFt: 25, cover: 'none' }] : [] } })
  })
  await page.goto('/battlefield/combat/' + id)
  const pending = page.waitForRequest(endpoint)
  await button(page, 'Ruler & areas').click()
  await pending
  await page.getByRole('combobox', { name: 'Template' }).selectOption('sphere')
  await expect(measurement(page)).toContainText('3 cells')
  const late = page.waitForResponse(r => r.url().endsWith('/targeting'))
  release()
  await late
  await expect(measurement(page)).toContainText('0 selected')
  await expect(page.getByLabel('Target list').getByRole('checkbox').first()).not.toBeChecked()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByRole('combobox', { name: 'Template' }).selectOption('line')
  await expect(page.getByRole('alert')).toContainText('Combat changed')
  await expect(page.getByLabel('Target list')).toHaveCount(0)
  await expect(page.getByLabel('HP amount')).toHaveCount(0)
})

async function startFight(page: Page) {
  const name = 'Mage ' + randomUUID().slice(0, 6)
  await page.goto('/')
  const id = await page.evaluate(async ({ tavern, profile, at, moduleUrl }) => {
    const { localEditor, record }: typeof import('../src/services/localEditor') = await import(moduleUrl)
    const send = await localEditor()
    if (!send) throw new Error('Editor unavailable')
    const map = await send('/api/v1/map-templates', 'POST', tavern)
    const actor = await send('/api/v1/profiles', 'POST', profile)
    if (!record(map) || !record(actor)) throw new Error('Missing map or profile')
    const reply = await send('/api/v1/map-templates/' + map.id + '/combats', 'POST', {
      requestId: crypto.randomUUID(), expectedRevision: 1,
      combatants: at.map(position => ({ profileId: actor.id, profileRevision: 1, at: position, initiative: 0 })),
    })
    if (!record(reply) || !record(reply.combat) || typeof reply.combat.id !== 'string') throw new Error('Missing draft')
    return reply.combat.id
  }, { tavern: lanternTavern, profile: { ...exampleProfiles[0], name, abilities }, at, moduleUrl: '/src/services/localEditor.ts' })
  await page.goto('/battlefield/combat/' + id)
  await button(page, 'Start combat').click()
  await expect(button(page, 'End turn')).toBeVisible()
  return name
}

test('Lantern Tavern targeting uses the saved abilities and changes HP only on confirmation', async ({ page }, info) => {
  test.skip(process.env.VTT_EXPECT_LIBRARY !== '1', 'requires disposable PostgreSQL and local DM API')
  test.setTimeout(90000)
  const name = await startFight(page)
  let writes = 0
  page.on('request', request => { if (request.url().endsWith('/commands')) writes++ })
  await button(page, 'Ruler & areas').click()
  await expect(measurement(page)).toContainText('25 ft')
  await page.getByRole('combobox', { name: 'Ability' }).selectOption('0')
  await expect(measurement(page)).toContainText('Out of range')
  await page.getByRole('combobox', { name: 'Ability' }).selectOption('1')
  await expect(measurement(page)).toContainText('In range')
  const shape = page.getByRole('combobox', { name: 'Template' })
  await shape.selectOption('cone')
  const map = page.getByRole('application')
  await page.mouse.move(0, 0)
  await map.focus()
  const rotated = page.waitForRequest(req => req.url().endsWith('/targeting') && req.postDataJSON().aim.facing === 7)
  await page.keyboard.press('f')
  await rotated
  await expect(page.getByText('Southwest', { exact: true })).toBeVisible()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(measurement(page)).toContainText('5 ft')
  await shape.selectOption('sphere')
  await page.getByRole('combobox', { name: 'Radius' }).selectOption('10')
  await button(page, 'Ground').click()
  await button(page, 'Top-down view').click()
  await expect(page.getByText('View: top-down')).toBeVisible()
  const canvas = page.locator('canvas')
  await canvas.click({ position: await project(canvas, { yaw: 0, polar: TOP_POLAR, level: 0 }, at[1]) })
  await expect(measurement(page)).toContainText('25 ft')
  const boxes = page.getByLabel('Target list').getByRole('checkbox')
  await expect(boxes.nth(1)).toBeChecked()
  await expect(boxes.nth(2)).not.toBeChecked()
  await expect(page.getByText('View: top-down')).toBeVisible()
  const path = info.outputPath('targeting.png')
  await page.locator('.combat-field').screenshot({ path })
  await info.attach('targeting.png', { path, contentType: 'image/png' })
  await button(page, 'All floors').click()
  await boxes.nth(1).uncheck()
  await boxes.nth(2).check()
  await expect(button(page, 'Review HP for ' + name + ' 2')).toBeDisabled()
  await button(page, 'Review HP for ' + name + ' 3').click()
  const hp = page.getByRole('status', { name: 'Hit points' })
  const before = parseInt(await hp.innerText())
  await page.getByLabel('HP amount').fill('2')
  expect(writes).toBe(0)
  await button(page, 'Apply damage').click()
  await expect(hp).toContainText((before - 2) + ' /')
  expect(writes).toBe(1)
  await expect(page.getByLabel('HP amount')).toHaveCount(0)
  await expect(boxes.nth(2)).toBeChecked()
  await expect(boxes.nth(1)).not.toBeChecked()
  await page.reload()
  await expect(button(page, 'Ruler & areas')).toBeVisible()
  await page.getByRole('button', { name: new RegExp(name + ' 3') }).first().click()
  await expect(hp).toContainText((before - 2) + ' /')
})

test('a multi-level fight keeps damage, expires a timed condition and clears only concentration links', async ({ page }, info) => {
  test.skip(process.env.VTT_EXPECT_LIBRARY !== '1', 'requires disposable PostgreSQL and local DM API')
  test.setTimeout(120000)
  await page.setViewportSize({ width: 375, height: 812 })
  const name = await startFight(page)
  const choose = (n: number) => page.getByRole('button', { name: new RegExp(name + ' ' + n) }).first().click()
  const list = page.getByRole('region', { name: 'Conditions' })
  const dialog = page.getByRole('dialog')
  const open = async (kind: string) => {
    await button(page, 'Add condition').click()
    await dialog.getByRole('combobox', { name: 'Condition' }).selectOption(kind)
  }
  const save = async () => {
    await button(page, 'Save condition').click()
    await expect(button(page, 'Add condition')).toBeEnabled()
  }
  await button(page, 'Ruler & areas').click()
  const ball = page.waitForResponse(r => r.url().endsWith('/targeting') && r.request().postDataJSON().aim.radiusFt === 30)
  await page.getByRole('combobox', { name: 'Template' }).selectOption('sphere')
  await page.getByRole('combobox', { name: 'Radius' }).selectOption('30')
  const reply = await (await ball).json()
  expect(new Set(reply.cells.map((c: { z: number }) => c.z)).size).toBeGreaterThan(1)
  await button(page, 'Review HP for ' + name + ' 2').click()
  await page.getByLabel('HP amount').fill('3')
  await button(page, 'Apply damage').click()
  await expect(page.getByRole('status', { name: 'Hit points' })).toContainText('29 / 32')
  await button(page, 'Close targeting').click()
  await choose(1)
  await button(page, 'Add condition').focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await open('concentrating')
  await dialog.getByLabel('DM note').fill('Hold')
  await save()
  await expect(list).toContainText('#4 · Concentrating')
  await choose(2)
  await open('grappled')
  await dialog.getByRole('checkbox', { name: 'Link to concentration #4' }).check()
  await save()
  await expect(list).toContainText('Walking and flight blocked')
  await open('poisoned')
  await dialog.getByRole('combobox', { name: 'Expires' }).selectOption('targetStart')
  await dialog.getByLabel('Occurrences left').fill('2')
  await save()
  await expect(list).toContainText('2 left')
  await list.getByRole('button', { name: 'Edit' }).last().click()
  await dialog.getByLabel('Occurrences left').fill('1')
  await dialog.getByLabel('DM note').fill('Expires on entry')
  const path = info.outputPath('condition-dialog.png')
  await page.screenshot({ path })
  await info.attach('condition-dialog.png', { path, contentType: 'image/png' })
  await save()
  await expect(list).toContainText('1 left')
  await button(page, 'End turn').click()
  await expect(list).not.toContainText('Poisoned')
  await expect(list).toContainText('Grappled')
  await expect(button(page, 'Confirm walk')).toHaveCount(0)
  await choose(1)
  await expect(list).toContainText('1 linked')
  page.once('dialog', dialog => dialog.accept())
  await button(page, 'End concentration').click()
  await expect(list).toContainText('Conditions · 0')
  await page.reload()
  await expect(button(page, 'Confirm walk')).toBeVisible()
  await expect(list).toContainText('Conditions · 0')
  await expect(page.getByRole('status', { name: 'Hit points' })).toContainText('29 / 32')
  const log = page.getByRole('region', { name: 'Combat log' })
  await expect(log).toContainText('Removed #4, #5.')
  await expect(log).toContainText('Removed #6.')
  await expect(log).toContainText('Expires on entry')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})

test('a stale condition edit refreshes the turn without reapplying the draft', async ({ page }) => {
  test.skip(process.env.VTT_EXPECT_LIBRARY !== '1', 'requires disposable PostgreSQL and local DM API')
  test.setTimeout(90000)
  await startFight(page)
  await button(page, 'Add condition').click()
  await page.getByRole('dialog').getByLabel('DM note').fill('Do not replay')
  await page.evaluate(async moduleUrl => {
    const { localEditor }: typeof import('../src/services/localEditor') = await import(moduleUrl)
    const send = await localEditor()
    if (!send) throw new Error('Missing second DM session')
    const id = location.pathname.split('/').at(-1)
    await send('/api/v1/combats/' + id + '/commands', 'POST', { requestId: crypto.randomUUID(), command: { kind: 'pause' } }, 2)
  }, '/src/services/localEditor.ts')
  await button(page, 'Save condition').click()
  await expect(page.getByRole('alert')).toContainText('Another tab changed')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('status', { name: 'Turn' })).toContainText('Paused')
  await expect(button(page, 'Add condition')).toHaveCount(0)
  await button(page, 'Resume').click()
  await expect(button(page, 'Add condition')).toBeEnabled()
  await expect(page.getByRole('region', { name: 'Conditions' })).toContainText('Conditions · 0')
  await expect(page.getByRole('region', { name: 'Combat log' })).not.toContainText('Do not replay')
})
