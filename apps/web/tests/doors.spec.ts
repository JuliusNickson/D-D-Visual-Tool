import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { lanternTavern } from '../../../shared/lantern-tavern'
import { exampleProfiles } from '../../../shared/profiles'
import { TOP_POLAR } from '../src/engine/cameraPose'
import { project } from './tavern-view'

const moduleUrl = '/src/services/localEditor.ts'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const map = (page: Page) => page.getByRole('application')
const panel = (page: Page) => page.getByRole('region', { name: 'Doors' })
const state = (page: Page) => page.getByRole('status', { name: 'Door state' })
const feet = (page: Page, n: number) => expect(page.locator('.combat-balance')).toContainText('Walk ' + n + ' / 30 ft')

// The tavern with one perimeter wall moved inside as a closed door between (3, 3) and (4, 3).
const inner = lanternTavern.mapData.edges[0].id
const hall = { ...lanternTavern, name: 'Doorway test', mapData: { ...lanternTavern.mapData,
  edges: lanternTavern.mapData.edges.map(e => e.id === inner
    ? { ...e, at: { x: 3, y: 3, z: 0 }, side: 'positiveX', kind: 'door', state: 'closed' } : e) } }

async function startFight(page: Page) {
  const name = 'Scout ' + randomUUID().slice(0, 6)
  await page.goto('/')
  const id = await page.evaluate(async ({ hall, profile, moduleUrl }) => {
    const { localEditor, record }: typeof import('../src/services/localEditor') = await import(moduleUrl)
    const send = await localEditor()
    if (!send) throw new Error('Editor unavailable')
    const map = await send('/api/v1/map-templates', 'POST', hall)
    const actor = await send('/api/v1/profiles', 'POST', profile)
    if (!record(map) || !record(actor)) throw new Error('Missing map or profile')
    const reply = await send('/api/v1/map-templates/' + map.id + '/combats', 'POST', {
      requestId: crypto.randomUUID(), expectedRevision: 1,
      combatants: [2, 5].map(x => ({ profileId: actor.id, profileRevision: 1, at: { x, y: 3, z: 0 }, initiative: 0 })),
    })
    if (!record(reply) || !record(reply.combat) || typeof reply.combat.id !== 'string') throw new Error('Missing draft')
    return reply.combat.id
  }, { hall, profile: { ...exampleProfiles[0], name, speeds: { ...exampleProfiles[0].speeds, walk: 30, fly: 0 } }, moduleUrl })
  await page.goto('/battlefield/combat/' + id)
  await panel(page).getByRole('combobox', { name: 'Door' }).selectOption(inner)
  await expect(panel(page)).toContainText('Doors change only during active combat.')
  await button(page, 'Start combat').click()
  await expect(button(page, 'End turn')).toBeVisible()
  return name
}

async function step(page: Page) {
  await map(page).focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await button(page, 'Confirm walk').click()
}

test.describe('doors in a saved fight', () => {
  test.skip(process.env.VTT_EXPECT_LIBRARY !== '1', 'requires disposable PostgreSQL and local DM API')
  test.setTimeout(90_000)

  test('a creature opens a door by keyboard on a phone and keeps walking', async ({ page }, info) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const name = await startFight(page)
    const choice = panel(page).getByRole('combobox', { name: 'Door' })
    await expect(state(page)).toHaveCount(0)
    await choice.selectOption(inner)
    await expect(state(page)).toContainText('Closed Ground (3, 3), east side')
    await expect(button(page, name + ' 1 opens it')).toBeDisabled()
    await expect(panel(page)).toContainText('must stand next to the door')
    await page.mouse.move(0, 0)
    await step(page)
    await feet(page, 25)
    await expect(panel(page)).toContainText('Uses the free interaction')
    await button(page, name + ' 1 opens it').focus()
    await page.keyboard.press('Enter')
    await expect(state(page)).toContainText('Open')
    await expect(page.locator('.combat-balance')).toContainText('Free interaction Used')
    await feet(page, 25)
    await step(page)
    await feet(page, 20)
    await expect(panel(page)).toContainText('This costs the action')
    const path = info.outputPath('door-phone.png')
    await panel(page).scrollIntoViewIfNeeded()
    await page.screenshot({ path })
    await info.attach('door-phone.png', { path, contentType: 'image/png' })
    await button(page, name + ' 1 closes it').click()
    await expect(state(page)).toContainText('Closed')
    await expect(button(page, 'Action spent')).toBeVisible()
    await expect(button(page, name + ' 1 opens it')).toBeDisabled()
    await expect(panel(page)).toContainText('No free interaction or action left')
    const log = page.getByRole('region', { name: 'Combat log' })
    await expect(log).toContainText(name + ' 1 opened the door at Ground (3, 3), east side.')
    await expect(log).toContainText(name + ' 1 closed the door at Ground (3, 3), east side with an action.')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    // The other creature gets its own interaction, and no door is beside it.
    await button(page, 'End turn').click()
    await expect(page.locator('.combat-balance')).toContainText('Free interaction Available')
    await expect(state(page)).toHaveCount(0)
  })

  test('the DM picks doors on the map, and rulings refresh cover and survive a reload', async ({ page }, info) => {
    const name = await startFight(page)
    const choice = panel(page).getByRole('combobox', { name: 'Door' })
    const outer = lanternTavern.mapData.edges.find(e => e.kind === 'door')!.id
    await choice.selectOption(outer)
    await button(page, 'Top-down view').click()
    await expect(page.getByText('View: top-down')).toBeVisible()
    const canvas = page.locator('canvas')
    const view = { yaw: 0, polar: TOP_POLAR, level: 0 }
    const doorway = { x: 3, y: 3, z: 0 }
    const click = async (dx: number) => canvas.click({ position: await project(canvas, view, doorway, dx) })
    // The square beside the door still picks a destination.
    await click(0)
    await expect(page.getByRole('status', { name: 'Destination' })).toContainText('To Ground (3, 3)')
    await expect(choice).toHaveValue(outer)
    await click(0.5)
    await expect(choice).toHaveValue(inner)
    await button(page, 'DM lock').click()
    await expect(state(page)).toContainText('Locked')
    await expect(page.locator('.map-pin', { hasText: 'Locked' })).toBeVisible()
    await expect(panel(page)).toContainText(name + ' 1 must stand next to the door.')
    await expect(page.locator('.combat-balance')).toContainText('Free interaction Available')

    await button(page, 'Ruler & areas').click()
    const measured = page.getByRole('status', { name: 'Measurement' })
    await expect(measured).toContainText('Total cover')
    await button(page, 'DM open').click()
    await expect(state(page)).toContainText('Open')
    await expect(measured).toContainText('No cover')
    await button(page, 'Close targeting').click()
    await click(0.5)
    await expect(choice).toHaveValue(inner)
    const path = info.outputPath('door-map.png')
    await page.locator('.combat-field').screenshot({ path })
    await info.attach('door-map.png', { path, contentType: 'image/png' })
    await button(page, 'DM lock').click()
    await expect(state(page)).toContainText('Locked')
    await page.reload()
    await choice.selectOption(inner)
    await expect(state(page)).toContainText('Locked')
    await button(page, 'DM unlock').click()
    await expect(state(page)).toContainText('Closed')
    await expect(page.getByRole('region', { name: 'Combat log' })).toContainText('DM locked the door at Ground (3, 3), east side.')
  })

  test('a fight with broken terrain and a falling creature still opens, and its log reads in words', async ({ page }) => {
    const name = await startFight(page)
    await page.evaluate(async ({ moduleUrl, doorId }) => {
      const { localEditor }: typeof import('../src/services/localEditor') = await import(moduleUrl)
      const send = await localEditor()
      if (!send) throw new Error('Missing second DM session')
      const path = '/api/v1/combats/' + location.pathname.split('/').at(-1) + '/commands'
      const commands = [
        { kind: 'setObjectHp', objectId: doorId, currentHp: 5, maximumHp: 5 }, { kind: 'damageObject', objectId: doorId, amount: 5 },
        { kind: 'collapseFloor', cells: [{ x: 2, y: 3, z: 0 }] },
      ]
      for (const [i, command] of commands.entries())
        await send(path, 'POST', { requestId: crypto.randomUUID(), command }, 2 + i)
    }, { moduleUrl, doorId: inner })
    await page.reload()
    await expect(page.getByText('SAVED COMBAT · REVISION 5')).toBeVisible()
    await expect(page.locator('.token-label[data-token-id]')).toHaveCount(2)
    // The broken door is gone from the list. The south door is still there.
    await expect(panel(page).getByRole('option', { name: /south side/ })).toHaveCount(1)
    await expect(panel(page).getByRole('option', { name: /east side/ })).toHaveCount(0)
    const log = page.getByRole('region', { name: 'Combat log' })
    await expect(log).toContainText('5 damage to the door at Ground (3, 3), east side. It broke.')
    await expect(log).toContainText('No floor under ' + name + ' 1.')
    await button(page, 'End turn').click()
    await expect(page.getByText('SAVED COMBAT · REVISION 6')).toBeVisible()
  })

  test('a stale tab refreshes the door instead of repeating the change', async ({ page }) => {
    await startFight(page)
    await panel(page).getByRole('combobox', { name: 'Door' }).selectOption(inner)
    await page.evaluate(async ({ moduleUrl, doorId }) => {
      const { localEditor }: typeof import('../src/services/localEditor') = await import(moduleUrl)
      const send = await localEditor()
      if (!send) throw new Error('Missing second DM session')
      const id = location.pathname.split('/').at(-1)
      await send('/api/v1/combats/' + id + '/commands', 'POST',
        { requestId: crypto.randomUUID(), command: { kind: 'setDoor', doorId, state: 'locked' } }, 2)
    }, { moduleUrl, doorId: inner })
    await button(page, 'DM open').click()
    await expect(page.getByRole('alert')).toContainText('Another tab changed')
    await expect(state(page)).toContainText('Locked')
    await expect(page.getByText('SAVED COMBAT · REVISION 3')).toBeVisible()
  })
})
