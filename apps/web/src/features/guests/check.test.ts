import { expect, it } from 'vitest'
import { validRoom, validUpdate } from './check'

const id = '12345678-abcd-abcd-abcd-123456789abc'
const view = {
  id,
  role: 'spectator',
  combatants: [],
  owned: [],
  phase: 'active',
  round: 1,
  current: null,
  order: [],
  battlefield: { width: 10, height: 10, surfaces: [], edges: [], connections: [], props: [] },
}
it('accepts blank visibility and rejects private fields, hidden turns and malformed geometry', () => {
  expect(validUpdate({ sequence: 1, view })).toBe(true)
  for (const patch of [
    { revision: 5 },
    { role: 'dm' },
    { current: id },
    { order: [id] },
    { owned: [{ id }] },
    { battlefield: { ...view.battlefield, surfaces: [{ x: 10, y: 1, z: 0, assetId: 'dungeon_floor_stone' }] } },
  ]) {
    expect(validUpdate({ sequence: 1, view: { ...view, ...patch } })).toBe(false)
  }
})
it('checks recovered room metadata and forbids spectator ownership', () => {
  const spec = { role: 'spectator', owned: [], tokens: [], objects: [], cells: [] }
  const room = { roomId: id, guestPort: 3012, members: [{ memberId: id, active: false, spec }] }
  expect(validRoom(room)).toBe(true)
  expect(validRoom({ ...room, invite: 'secret' })).toBe(false)
  expect(validRoom({ ...room, members: [{ memberId: id, active: true, spec: { ...spec, owned: [id] } }] })).toBe(
    false,
  )
})
