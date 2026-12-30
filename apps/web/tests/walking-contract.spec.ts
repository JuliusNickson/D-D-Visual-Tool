import { expect, test } from '@playwright/test'
import type { StartWalk, WalkIntent, WalkPoint } from '../../../shared/protocol'

// Exercise the existing editor transport against the Rust contract before binding the overlay.
// Starting an exercise replaces the API process's previous practice walk.
test('the local DM can preview and confirm a tavern route through the Vite proxy', async ({ page }) => {
  test.skip(process.env.VTT_EXPECT_WALKS !== '1' && process.env.VTT_EXPECT_LIBRARY !== '1',
    'requires a fresh local editor API')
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
