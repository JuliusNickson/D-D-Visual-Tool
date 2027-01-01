import type { GuestUpdate, SavedRoom } from '../../../../../shared/protocol'
import { portable } from '../maps/drafts'

export const id = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
export const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && !!v && !Array.isArray(v)
const keys = (v: unknown, names: string): v is Record<string, unknown> =>
  object(v) && Object.keys(v).sort().join(' ') === names.split(' ').sort().join(' ')
const int = (v: unknown, low = 0, high = 4294967295): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= low && v <= high
const cell = (c: unknown) => keys(c, 'x y z') && int(c.x, 0, 39) && int(c.y, 0, 39) && int(c.z, -4, 8)
const ids = (v: unknown): v is string[] => Array.isArray(v) && v.every(id) && new Set(v).size === v.length

export function validRoom(r: unknown): r is SavedRoom {
  return (
    keys(r, 'roomId guestPort members') &&
    id(r.roomId) &&
    int(r.guestPort, 1, 65535) &&
    Array.isArray(r.members) &&
    r.members.every(
      (m: unknown) =>
        keys(m, 'memberId active spec') &&
        id(m.memberId) &&
        typeof m.active === 'boolean' &&
        keys(m.spec, 'role owned tokens cells objects') &&
        (m.spec.role === 'player' || m.spec.role === 'spectator') &&
        ids(m.spec.owned) &&
        (m.spec.role === 'player' || !m.spec.owned.length) &&
        ids(m.spec.tokens) &&
        ids(m.spec.objects) &&
        Array.isArray(m.spec.cells) &&
        m.spec.cells.every(cell),
    )
  )
}

export function validUpdate(input: unknown): input is GuestUpdate {
  if (!keys(input, 'sequence view') || !int(input.sequence, 1)) return false
  const v = input.view
  if (
    !keys(v, 'id role battlefield combatants owned phase round current order') ||
    !id(v.id) ||
    (v.role !== 'player' && v.role !== 'spectator') ||
    !int(v.round) ||
    typeof v.phase !== 'string' ||
    !['draft', 'active', 'paused', 'completed'].includes(v.phase) ||
    !keys(v.battlefield, 'width height surfaces props edges connections') ||
    !portable({ schemaVersion: 1, name: '', mapData: { ...v.battlefield, spawns: [] } }) ||
    !ids(v.order) ||
    !Array.isArray(v.combatants) ||
    !Array.isArray(v.owned) ||
    v.order.length !== v.combatants.length ||
    v.order.length > 32 ||
    (v.current !== null && (!id(v.current) || !v.order.includes(v.current)))
  )
    return false
  const visible = new Set(v.order)
  const controlled = new Set<string>()
  for (const c of v.combatants) {
    if (
      !keys(c, 'id name kind emblem sizeCells position controlled') ||
      !id(c.id) ||
      !visible.delete(c.id) ||
      typeof c.name !== 'string' ||
      !int(c.sizeCells, 1, 4) ||
      !cell(c.position) ||
      typeof c.emblem !== 'string' ||
      !['hawk', 'stag', 'wolf', 'serpent'].includes(c.emblem) ||
      (c.kind !== 'enemy' && c.kind !== 'player') ||
      typeof c.controlled !== 'boolean'
    )
      return false
    if (c.controlled) {
      if (v.role !== 'player' || c.kind !== 'player') return false
      controlled.add(c.id)
    }
  }
  for (const a of v.owned) {
    if (
      !keys(
        a,
        'id currentHp maximumHp temporaryHp remainingFeet remainingFlightFeet action bonusAction reaction interaction',
      ) ||
      !id(a.id) ||
      !controlled.delete(a.id) ||
      !int(a.maximumHp, 1) ||
      !int(a.currentHp, 0, a.maximumHp) ||
      !int(a.temporaryHp) ||
      !int(a.remainingFeet) ||
      !int(a.remainingFlightFeet) ||
      ![a.action, a.bonusAction, a.reaction, a.interaction].every((x) => typeof x === 'boolean')
    )
      return false
  }
  return !controlled.size
}
