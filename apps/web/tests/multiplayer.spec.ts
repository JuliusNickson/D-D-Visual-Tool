import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { validUpdate } from '../src/features/guests/check'
import type { CombatCommand, GuestUpdate } from '../../../shared/protocol'
import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { lanternTavern } from '../../../shared/lantern-tavern'
import { exampleProfiles } from '../../../shared/profiles'

const moduleUrl = '/src/services/localEditor.ts'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const hall = lanternTavern
async function startFight(page: Page, party = false) {
  const name = 'Scout ' + randomUUID().slice(0, 6)
  await page.goto('/')
  const id = await page.evaluate(
    async ({ hall, profiles, moduleUrl }) => {
      const { localEditor, record }: typeof import('../src/services/localEditor') = await import(moduleUrl)
      const send = await localEditor()
      if (!send) throw new Error('Editor unavailable')
      const map = await send('/api/v1/map-templates', 'POST', hall)
      if (!record(map)) throw new Error('Missing map')
      const combatants = []
      for (const [i, profile] of profiles.entries()) {
        const actor = await send('/api/v1/profiles', 'POST', profile)
        if (!record(actor)) throw new Error('Missing profile')
        combatants.push({
          profileId: actor.id,
          profileRevision: 1,
          at: { x: i + 1, y: 1, z: 0 },
          initiative: 15 - i,
        })
      }
      const reply = await send('/api/v1/map-templates/' + map.id + '/combats', 'POST', {
        requestId: crypto.randomUUID(),
        expectedRevision: 1,
        combatants,
      })
      if (!record(reply) || !record(reply.combat) || typeof reply.combat.id !== 'string')
        throw new Error('Missing draft')
      return reply.combat.id
    },
    {
      hall,
      profiles: Array.from({ length: party ? 6 : 2 }, (_, i) =>
        i === 5
          ? { ...exampleProfiles[1], name: 'Hidden Warden', sizeCells: 1 }
          : { ...exampleProfiles[0], name: name + ' ' + (i + 1) },
      ),
      moduleUrl,
    },
  )
  await page.goto('/battlefield/combat/' + id)
  await button(page, 'Start combat').click()
  await expect(button(page, 'End turn')).toBeVisible()
  await page.locator('.lobby summary').click()
  await button(page, 'Create room').click()
  return id
}

// Let Chromium send the real same-origin request. A Playwright route.fetch()
// replay may omit Fetch Metadata and be rejected before the action commits.
async function loseReply(player: Page, disconnect: boolean) {
  await player.evaluate((disconnect) => {
    const original = window.fetch
    window.fetch = async (input, init) => {
      const response = await original(input, init)
      if (response.url.endsWith('/commands')) {
        window.fetch = original
        if (response.status === 204) {
          if (disconnect) window.dispatchEvent(new Event('drop-test-socket'))
          throw new TypeError('Simulated lost acknowledgement')
        }
      }
      return response
    }
  }, disconnect)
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
  await loseReply(player, false)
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

// Own the API process for this scenario. Never stop an externally managed server.
async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return
  const done = once(child, 'exit')
  child.kill()
  await done
}

function dm(page: Page, id: string, action?: CombatCommand) {
  return page.evaluate(
    async ({ url, id, action }) => {
      const api: typeof import('../src/features/combat/api') = await import(url)
      const view = await api.readCombat(id)
      return action ? (await api.command(view, action)).view : view
    },
    { url: '/src/features/combat/api.ts', id, action },
  )
}

test('five players complete a round, reconnect and resume after a server restart', async ({ page, browser }) => {
  const binary = process.env.VTT_M8_SERVER
  if (!binary) return test.skip(true, 'Requires an isolated Rust server and disposable database')
  if (!process.env.DATABASE_URL) throw Error('Set DATABASE_URL to a disposable PostgreSQL database')
  test.setTimeout(300000)
  page.setDefaultTimeout(15000)
  if (process.env.VTT_API_URL) throw Error('Unset VTT_API_URL for this local test')
  const health = 'http://127.0.0.1:3001/health'
  if (
    await fetch(health)
      .then(() => true)
      .catch(() => false)
  )
    throw Error('Stop the existing API on port 3001')
  const launch = () =>
    spawn(binary, [], {
      env: {
        ...process.env,
        BIND_ADDR: '127.0.0.1:3001',
        VTT_LOCAL_EDITOR: '1',
        VTT_EDITOR_PORT: '5173',
        VTT_GUEST_PORT: '3012',
      },
      stdio: 'inherit',
    })
  let child = launch()
  async function ready() {
    await expect
      .poll(
        async () => {
          if (child.exitCode !== null) throw Error('Test API stopped')
          return fetch(health)
            .then((r) => r.ok)
            .catch(() => false)
        },
        { timeout: 15000 },
      )
      .toBe(true)
  }
  const lobby = page.locator('.lobby')
  const players: Page[] = []
  try {
    await ready()
    const id = await startFight(page, true)
    const initial = await dm(page, id)
    const pcs = initial.combatants.filter((c) => c.kind === 'player')
    const enemy = initial.combatants.find((c) => c.kind === 'enemy')
    if (!enemy) throw Error('Expected hidden enemy')
    expect(pcs).toHaveLength(5)
    const frames: GuestUpdate[][] = pcs.map(() => [])
    const leaks: string[] = []
    async function seat(i: number) {
      const guest = players[i]
      const url = await lobby.getByRole('link').getAttribute('href')
      if (!url) throw Error('No room link')
      await lobby.getByLabel('Invitation', { exact: true }).selectOption('')
      await lobby.getByLabel('Guest role').selectOption('player')
      if (i > 0)
        await expect(
          lobby.getByRole('checkbox', { name: 'Control ' + pcs[i - 1].name, exact: true }),
        ).toBeDisabled()
      await lobby.getByLabel('Floor 0 ft', { exact: true }).check()
      for (const pc of pcs) await lobby.getByRole('checkbox', { name: 'Reveal ' + pc.name, exact: true }).check()
      await lobby.getByRole('checkbox', { name: 'Control ' + pcs[i].name, exact: true }).check()
      await button(page, 'Issue invitation').click()
      const code = await lobby.getByLabel(/Single-use code/).inputValue()
      await guest.goto(url)
      await guest.getByLabel('Invitation code').fill(code)
      await button(guest, 'Join room').click()
      await expect(guest.getByText('Live', { exact: true })).toBeVisible({ timeout: 15000 })
      await expect(guest.locator('aside li')).toHaveCount(5)
      await expect(guest.locator('aside section h2')).toHaveText(pcs[i].name)
    }
    for (const [i, pc] of pcs.entries()) {
      const guest = await browser.newPage({ viewport: { width: 920, height: 660 } })
      players.push(guest)
      if (i === 0)
        await guest.addInitScript(() => {
          const Native = window.WebSocket
          window.WebSocket = class extends Native {
            constructor(url: string | URL, protocols?: string | string[]) {
              super(url, protocols)
              window.addEventListener('drop-test-socket', () => this.close(), { once: true })
            }
          }
        })
      guest.setDefaultTimeout(15000)
      guest.on('request', (req) => {
        if (req.url().includes(enemy.id) || req.url().includes('editor-session') || req.url().includes('/history'))
          leaks.push('private request')
      })
      guest.on('websocket', (socket) =>
        socket.on('framereceived', ({ payload }) => {
          const raw = payload.toString()
          const update: unknown = JSON.parse(raw)
          if (
            !validUpdate(update) ||
            raw.includes(enemy.id) ||
            raw.includes(enemy.name) ||
            update.view.owned.length !== 1 ||
            update.view.owned[0].id !== pc.id ||
            update.view.battlefield.surfaces.some((c) => c.z !== 0)
          )
            leaks.push('unexpected player projection')
          else frames[i].push(update)
        }),
      )
      await seat(i)
    }
    expect(frames.map((f) => f.length)).toEqual([1, 1, 1, 1, 1])
    const edited = await dm(page, id, { kind: 'damage', combatantId: enemy.id, amount: 1 })
    expect(edited.revision).toBe(initial.revision + 1)
    // Observe more than two server polling intervals before any public change.
    await new Promise((resolve) => setTimeout(resolve, 2500))
    expect(frames.map((f) => f.length)).toEqual([1, 1, 1, 1, 1])
    const first = players[0]
    const requests: string[] = []
    first.on('request', (req) => {
      if (req.url().endsWith('/commands')) requests.push(req.postData() ?? '')
    })
    await loseReply(first, true)
    await Promise.all([first.waitForEvent('websocket'), button(first, 'Spend action').click()])
    await expect(button(first, 'Retry request')).toBeEnabled({ timeout: 10000 })
    await button(first, 'Retry request').click()
    await expect(first.getByText('Confirmed')).toBeVisible()
    expect(requests).toHaveLength(2)
    expect(requests[1]).toBe(requests[0])
    expect((await dm(page, id)).revision).toBe(edited.revision + 1)
    for (const [i, guest] of players.entries()) {
      await expect(button(guest, 'End turn')).toBeEnabled({ timeout: 10000 })
      for (const other of players.filter((p) => p !== guest))
        await expect(button(other, 'End turn')).toHaveCount(0, { timeout: 10000 })
      await button(guest, 'End turn').click()
      await expect.poll(async () => (await dm(page, id)).current).toBe(pcs[i + 1]?.id ?? enemy.id)
    }
    const roundTwo = await dm(page, id, { kind: 'endTurn', combatantId: enemy.id })
    expect(roundTwo.round).toBe(2)
    expect(roundTwo.revision).toBe(edited.revision + 7)
    for (const guest of players) await expect(guest.locator('h1')).toContainText('Round 2', { timeout: 10000 })
    await page.reload()
    await lobby.locator('summary').click()
    const member = lobby.locator('option').filter({ hasText: pcs[0].name })
    await lobby.getByLabel('Invitation', { exact: true }).selectOption({ label: await member.innerText() })
    await button(page, 'Revoke').click()
    await expect(first.getByText('Disconnected', { exact: true })).toBeVisible({ timeout: 16000 })
    await expect(first.locator('aside')).toHaveCount(0)
    await expect(players[1].getByText('Live', { exact: true })).toBeVisible()
    await stop(child)
    child = launch()
    await ready()
    await page.reload()
    await lobby.locator('summary').click()
    await expect(button(page, 'Create room')).toBeVisible()
    expect(await dm(page, id)).toEqual(roundTwo)
    await button(page, 'Create room').click()
    for (const i of pcs.keys()) await seat(i)
    await button(first, 'End turn').click()
    await expect(button(players[1], 'End turn')).toBeEnabled({ timeout: 10000 })
    expect((await dm(page, id)).revision).toBe(roundTwo.revision + 1)
    expect(leaks).toEqual([])
  } finally {
    await stop(child)
    await Promise.all(players.map((p) => p.close()))
  }
})
