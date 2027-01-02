import { test, expect } from '@playwright/test'

test('Ruined Waystation targeting, bridge collapse, turn expiry and recovery', async ({ page }) => {
  test.skip(process.env.VTT_EXPECT_LIBRARY !== '1', 'Requires disposable local PostgreSQL and Rust editor')
  test.setTimeout(120000)
  const restore = process.env.VTT_WAYSTATION_RESTORE_ID
  if (restore && !/^[0-9a-f-]{36}$/.test(restore)) throw Error('Invalid restored combat ID')
  const timings: number[] = []
  await page.addInitScript(() => {
    const counts = { buffers: 0, textures: 0 }
    Object.assign(window, { glCounts: counts })
    const gl = WebGL2RenderingContext.prototype
    const createBuffer = gl.createBuffer,
      createTexture = gl.createTexture
    gl.createBuffer = function () {
      counts.buffers++
      return createBuffer.call(this)
    }
    gl.createTexture = function () {
      counts.textures++
      return createTexture.call(this)
    }
  })
  page.on('requestfinished', (req) => {
    if (/\/combats\/[^/]+\/commands$/.test(req.url())) timings.push(req.timing().responseEnd)
  })
  if (restore) await page.goto('/battlefield/combat/' + restore)
  else {
    await page.goto('/battlefield/combat')
    await page.getByText('Playtest · Ruined Waystation').click()
    await page.getByRole('button', { name: 'Start waystation playtest' }).click()
  }
  await expect(page.getByRole('button', { name: 'End turn', exact: true })).toBeVisible({ timeout: 15000 })
  const id = page.url().split('/').at(-1)!
  const result = await page.evaluate(
    async ({ id, api, targeting, restore }) => {
      const { command, readCombat, readHistory }: typeof import('../src/features/combat/api') = await import(api)
      const { previewArea }: typeof import('../src/features/combat/targeting') = await import(targeting)
      let fight = await readCombat(id)
      const [hero, , , , , hound, sentry, , archer] = fight.combatants
      async function send(action: import('../../../shared/protocol').CombatCommand) {
        const receipt = await command(fight, action)
        fight = receipt.view
        return receipt.outcome
      }
      const cell = (x: number, y = 10, z = 0) => ({ x, y, z })
      const combatantId = hero.id
      if (!restore) {
        if (
          fight.lockedDoors.length !== 1 ||
          fight.terrain.breakTriggers?.length !== 1 ||
          fight.combatants.length !== 9
        )
          throw Error('Incomplete encounter')
        const doorId = fight.lockedDoors[0]
        await send({ kind: 'walk', combatantId, destination: cell(5) })
        await send({ kind: 'setDoor', doorId, state: 'closed' })
        await send({ kind: 'useDoor', doorId, combatantId, open: true })
        await send({ kind: 'walk', combatantId, destination: cell(6) })
        if (fight.combatants[0].remainingFeet !== 15) throw Error('Split walk budget')
        const shot = await previewArea(fight, {
          combatantId,
          ability: 0,
          aim: { kind: 'creature', combatantId: archer.id },
        })
        const spell = await previewArea(fight, {
          combatantId,
          ability: 1,
          aim: { kind: 'sphere', origin: hound.position, radiusFt: 5 },
        })
        if (
          !shot.inRange ||
          shot.distanceFt < 50 ||
          !spell.inRange ||
          !spell.targets.some((t) => t.combatantId === hound.id)
        )
          throw Error('Ranged preview')
        const save = await send({ kind: 'roll', diceCount: 1, dieSides: 20, bonus: 2 })
        if (save?.kind !== 'roll') throw Error('Missing saving throw')
        await send({ kind: 'damage', combatantId: hound.id, amount: save.total >= 13 ? 2 : 4 })
        await send({
          kind: 'applyCondition',
          effect: {
            kind: 'prone',
            sourceId: hero.id,
            targetId: hero.id,
            duration: { boundary: 'targetEnd', remaining: 1 },
            concentrationId: null,
            note: 'Plate',
          },
        })
        const objectId = fight.terrain.objectHp[0].objectId
        await send({ kind: 'damageObject', objectId, amount: 30 })
        if (!fight.terrain.unsupported.includes(sentry.id)) throw Error('Sentry did not fall')
        await send({ kind: 'landCreature', combatantId: sentry.id, destination: cell(12, 9), damage: 3 })
        await send({ kind: 'endTurn', combatantId })
      }
      const history = await readHistory(fight)
      return {
        revision: fight.revision,
        events: history.events.length,
        collapsed: fight.terrain.collapsed.length,
        unsupported: fight.terrain.unsupported,
        conditions: fight.conditions,
        active: fight.current === fight.combatants[1].id,
      }
    },
    { id, api: '/src/features/combat/api.ts', targeting: '/src/features/combat/targeting.ts', restore },
  )
  expect(result).toEqual({ revision: 15, events: 15, collapsed: 6, unsupported: [], conditions: [], active: true })
  await page.reload()
  await expect(page.getByRole('status', { name: 'Turn', exact: true })).toContainText('Orla')
  const board = page.getByRole('application')
  await board.focus()
  await expect(page.getByRole('button', { name: 'Top-down view' })).toBeEnabled()
  await page.keyboard.press('t')
  await expect(page.getByText('View: top-down')).toBeVisible()
  const metrics = await page.evaluate(async () => {
    const frames: number[] = []
    const gl = document.querySelector('canvas')?.getContext('webgl2')
    if (!gl || gl.isContextLost()) throw Error('No active WebGL2 scene')
    const counts = () => ({ ...Reflect.get(window, 'glCounts') })
    const before = counts()
    for (let i = 0; i < 31; i++) {
      const board = document.querySelector('[role=application]')
      if (i % 10 === 0) board?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      frames.push(await new Promise<number>((r) => requestAnimationFrame(r)))
    }
    return { elapsedMs: frames[30] - frames[0], before, after: counts(), lost: gl.isContextLost() }
  })
  expect(metrics.lost).toBe(false)
  console.log('Camera sample', metrics)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(board).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  if (!restore) console.log('Waystation command HTTP timings (ms)', timings)
})

test('Waystation guest recovers, sees a reveal and finishes a round with the DM', async ({ page, browser }) => {
  test.skip(
    process.env.VTT_EXPECT_GUEST !== '1' || !!process.env.VTT_WAYSTATION_RESTORE_ID,
    'Requires a guest listener and a fresh test fight',
  )
  test.setTimeout(120000)
  await page.goto('/battlefield/combat')
  await page.getByText('Playtest · Ruined Waystation').click()
  await page.getByRole('button', { name: 'Start waystation playtest' }).click()
  const lobby = page.locator('.lobby')
  await lobby.locator('summary').click()
  await lobby.getByRole('button', { name: 'Create room' }).click()
  await lobby.getByLabel('Guest role').selectOption('player')
  await lobby.getByLabel('Floor 0 ft', { exact: true }).check()
  await lobby.getByLabel('Reveal Vale').check()
  await lobby.getByLabel('Control Vale').check()
  await lobby.getByRole('button', { name: 'Issue invitation' }).click()
  const code = await lobby.getByLabel(/Single-use code/).inputValue()
  const link = await lobby.getByRole('link').getAttribute('href')
  if (!link) throw Error('Missing guest link')
  const guest = await browser.newPage()
  try {
    await guest.addInitScript(() => {
      const Native = window.WebSocket
      window.WebSocket = class extends Native {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols)
          window.addEventListener('interrupt', () => this.close(), { once: true })
        }
      }
    })
    await guest.goto(link)
    await guest.getByLabel('Invitation code').fill(code)
    await guest.getByRole('button', { name: 'Join room' }).click()
    const visible = guest.locator('aside li')
    await expect(visible).toHaveCount(1, { timeout: 10000 })
    await expect(guest.getByText(/Tower archer/)).toHaveCount(0)
    await lobby.getByLabel('Floor 5 ft', { exact: true }).check()
    await lobby.getByLabel('Reveal Tower archer').check()
    await lobby.getByRole('button', { name: 'Apply visibility' }).click()
    await expect(visible).toHaveCount(2)
    await Promise.all([
      guest.waitForEvent('websocket'),
      guest.evaluate(() => window.dispatchEvent(new Event('interrupt'))),
    ])
    const end = guest.getByRole('button', { name: 'End turn', exact: true })
    await expect(end).toBeEnabled()
    await expect(visible.last()).toContainText('Tower archer')
    await end.click()
    const turn = page.getByRole('status', { name: 'Turn', exact: true })
    for (const name of [
      'Orla',
      'Kest',
      'Bryn',
      'Sable',
      'Gate hound',
      'Bridge sentry',
      'Ford guard',
      'Tower archer',
    ]) {
      await expect(turn).toContainText(name, { timeout: 10000 })
      await page.getByRole('button', { name: 'End turn', exact: true }).click()
    }
    await expect(guest.locator('h1')).toContainText('Round 2')
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'End combat', exact: true }).click()
    await expect(guest.locator('h1')).toContainText('completed')
    await page.reload()
    await expect(turn).toContainText('Completed')
  } finally {
    await guest.close()
  }
})
