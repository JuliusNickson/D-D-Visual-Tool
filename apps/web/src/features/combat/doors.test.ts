import { describe, expect, it } from 'vitest'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { CombatView, MapEdge } from '../../../../../shared/protocol'
import { firstResolvedHit } from '../../engine/picking'
import { blocker, doorsOf, doorUse, rulings } from './doors'
import { untouched } from './terrain'

const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const edge = (n: number, x: number, state: MapEdge['state'], z = 0): MapEdge =>
  ({ id: id(n), at: { x, y: 3, z }, side: 'positiveX', kind: 'door', state })
const map = (...edges: MapEdge[]) => ({ ...lanternTavern, mapData: { ...lanternTavern.mapData, edges } })

const view: CombatView = {
  conditions: [], lockedDoors: [], terrain: untouched,
  id: id(1), revision: 3, templateId: id(2), sourceRevision: 1, document: map(edge(7, 3, 'closed')),
  phase: 'active', round: 1, current: id(3),
  combatants: [3, 4].map(n => ({ id: id(n), name: 'Hawk', kind: 'player', emblem: 'hawk', sizeCells: 1,
    speedFeet: 30, remainingFeet: 30, flightSpeedFeet: 0, remainingFlightFeet: 0, position: { x: n, y: 3, z: 0 } })),
  order: [3, 4].map(n => ({ combatantId: id(n), initiative: 7, currentHp: 20, maximumHp: 20, temporaryHp: 0,
    downStatus: null, action: true, bonusAction: true, reaction: true, interaction: true })),
}
const spent = (patch: Partial<CombatView['order'][0]>) => ({ ...view, order: [{ ...view.order[0], ...patch }, view.order[1]] })
const moved = (position: { x: number; y: number; z: number }, sizeCells = 1) =>
  ({ ...view, combatants: [{ ...view.combatants[0], position, sizeCells }, { ...view.combatants[1], position: { x: 9, y: 8, z: 0 } }] })
const use = (v: CombatView) => doorUse(v, doorsOf(v)[0], () => 'Hawk')

describe('door controls', () => {
  it('reads each state and both squares, and ignores walls', () => {
    const wall: MapEdge = { ...edge(8, 5, 'intact'), kind: 'wall' }
    const doors = doorsOf({ document: map(edge(5, 1, 'open'), wall, edge(6, 2, 'closed'), edge(7, 3, 'closed')), lockedDoors: [id(7)] })
    expect(doors.map(d => d.state)).toEqual(['open', 'closed', 'locked'])
    expect(doors[2].squares).toEqual([{ x: 3, y: 3, z: 0 }, { x: 4, y: 3, z: 0 }])
  })
  it('offers the free interaction first, then the action, then nothing', () => {
    expect(use(view)).toEqual({ open: true, cost: 'free', problem: null })
    expect(use(spent({ interaction: false }))).toEqual({ open: true, cost: 'action', problem: null })
    expect(use(spent({ interaction: false, action: false }))?.problem).toContain('No free interaction')
    expect(use({ ...view, phase: 'paused' })).toBeNull()
  })
  it('needs an unlocked door on the same floor beside the current creature', () => {
    expect(use(moved({ x: 4, y: 3, z: 0 }))?.problem).toBeNull()
    for (const at of [{ x: 2, y: 3, z: 0 }, { x: 3, y: 4, z: 0 }, { x: 3, y: 3, z: 2 }])
      expect(use(moved(at))?.problem).toBe('Hawk must stand next to the door.')
    expect(use({ ...view, lockedDoors: [id(7)] })?.problem).toContain('Locked')
  })
  it('keeps a door open around a wide creature but not one beside it', () => {
    const open = map(edge(7, 3, 'open'))
    const across = { ...moved({ x: 3, y: 2, z: 0 }, 2), document: open }
    expect(blocker(across, doorsOf(across)[0])?.id).toBe(id(3))
    expect(use(across)).toMatchObject({ open: false, problem: 'A creature is standing in the doorway.' })
    expect(use({ ...moved({ x: 4, y: 2, z: 0 }, 2), document: open })?.problem).toBeNull()
  })
  it('offers the DM every other state', () => {
    for (const state of ['open', 'closed', 'locked'] as const)
      expect(rulings[state].map(([to]) => to).concat(state).sort()).toEqual(['closed', 'locked', 'open'])
  })
  it('picks a door through its overlay and rejects a broken target', () => {
    const overlay = { userData: { gameplay: 'ignore' }, parent: null }
    const hit = (userData: Record<string, unknown>) =>
      firstResolvedHit([{ node: { userData, parent: overlay }, point: { x: 4, y: 0.5, z: 3.5 } }])
    const cell = { x: 3, y: 3, z: 0 }
    expect(hit({ gameplay: 'door', doorId: id(7), cell })).toEqual({ cell, doorId: id(7) })
    expect(hit({ gameplay: 'door', cell })).toBeNull()
  })
})
