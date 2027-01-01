import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { lanternTavern } from '../../../shared/lantern-tavern'
import { exampleProfiles } from '../../../shared/profiles'

const moduleUrl = '/src/services/localEditor.ts'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const hall = lanternTavern
async function startFight(page: Page) {
  const name = 'Scout ' + randomUUID().slice(0, 6)
  await page.goto('/')
  const id = await page.evaluate(
    async ({ hall, profile, moduleUrl }) => {
      const { localEditor, record }: typeof import('../src/services/localEditor') = await import(moduleUrl)
      const send = await localEditor()
      if (!send) throw new Error('Editor unavailable')
      const map = await send('/api/v1/map-templates', 'POST', hall)
      const actor = await send('/api/v1/profiles', 'POST', profile)
      if (!record(map) || !record(actor)) throw new Error('Missing map or profile')
      const reply = await send('/api/v1/map-templates/' + map.id + '/combats', 'POST', {
        requestId: crypto.randomUUID(),
        expectedRevision: 1,
        combatants: [2, 5].map((x) => ({
          profileId: actor.id,
          profileRevision: 1,
          at: { x, y: 3, z: 0 },
          initiative: 15 - x,
        })),
      })
      if (!record(reply) || !record(reply.combat) || typeof reply.combat.id !== 'string')
        throw new Error('Missing draft')
      return reply.combat.id
    },
    {
      hall,
      profile: { ...exampleProfiles[0], name, speeds: { ...exampleProfiles[0].speeds, walk: 30, fly: 0 } },
      moduleUrl,
    },
  )
  await page.goto('/battlefield/combat/' + id)
  await button(page, 'Start combat').click()
  await expect(button(page, 'End turn')).toBeVisible()
  await page.locator('.lobby summary').click()
  await button(page, 'Create room').click()
}

test('independent guests, live reveal, lost reply, turn sync and revocation', async ({ page, browser }) => {
  test.skip(process.env.VTT_EXPECT_GUEST !== '1', 'Requires a built guest app and disposable saved rooms')
  test.setTimeout(120000)
  page.setDefaultTimeout(10000)
  await startFight(page)
  const lobby = page.locator('.lobby')
  const url = await lobby.getByRole('link').getAttribute('href')
  async function join(player: number | null) {
    await lobby.getByLabel('Invitation', { exact: true }).selectOption('')
    if (player !== null) {
      await lobby.getByLabel('Guest role').selectOption('player')
      await lobby.getByLabel('Floor 0 ft', { exact: true }).check()
      await lobby
        .getByRole('checkbox', { name: /^Reveal / })
        .nth(player)
        .check()
      await lobby
        .getByRole('checkbox', { name: /^Control / })
        .nth(player)
        .check()
    }
    await button(page, 'Issue invitation').click()
    const code = await lobby.getByLabel(/Single-use code/).inputValue({ timeout: 5000 })
    const guest = await browser.newPage()
    guest.setDefaultTimeout(10000)
    await guest.goto(url!)
    await guest.getByLabel('Invitation code').fill(code)
    await button(guest, 'Join room').click()
    await expect(guest.getByText('Live', { exact: true })).toBeVisible({ timeout: 10000 })
    return guest
  }
  const player = await join(0)
  await expect(player.locator('aside li')).toHaveCount(1)
  await player.route(
    '**/commands',
    async (route) => {
      await route.fetch()
      await route.abort()
    },
    { times: 1 },
  )
  await button(player, 'Spend action').click()
  await button(player, 'Retry request').click()
  await expect(player.getByText('Confirmed')).toBeVisible()
  await expect(button(player, 'Used · action')).toBeDisabled()
  const spectator = await join(null)
  await expect(spectator.getByText(/Waiting for the DM/)).toBeVisible()
  await lobby.getByLabel('Floor 0 ft', { exact: true }).check()
  await lobby
    .getByRole('checkbox', { name: /^Reveal / })
    .first()
    .check()
  await button(page, 'Apply visibility').click()
  await expect(spectator.locator('aside li')).toHaveCount(1)
  await expect(spectator.locator('aside fieldset')).toHaveCount(0)
  await button(player, 'End turn').click()
  await expect(page.locator('.initiative button').nth(1)).toHaveAttribute('aria-current', 'step', {
    timeout: 10000,
  })
  await page.reload()
  await page.locator('.lobby summary').click()
  await lobby.getByLabel('Invitation', { exact: true }).selectOption({ index: 1 })
  await lobby.getByLabel('Invitation', { exact: true }).selectOption({
    value: (await lobby
      .locator('option')
      .filter({ hasText: 'spectator ·' })
      .first()
      .getAttribute('value')) as string,
  })
  await button(page, 'Revoke').click()
  await expect(spectator.getByText('Disconnected', { exact: true })).toBeVisible({ timeout: 16000 })
  await spectator.close()
  await player.close()
})
