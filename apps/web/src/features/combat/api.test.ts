import { describe, expect, it } from 'vitest'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { CombatView } from '../../../../../shared/protocol'
import { isTavern } from '../maps/tavern'
import { checkedCombat, checkedReceipt, validScore } from './api'
import { untouched } from './terrain'

const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const view: CombatView = {
  conditions: [], lockedDoors: [], terrain: untouched,
  id: id(1), revision: 3, templateId: id(2), sourceRevision: 1, document: lanternTavern,
  phase: 'active', round: 1, current: id(3),
  combatants: [3, 4].map(n => ({ id: id(n), name: 'Hawk', kind: 'player', emblem: 'hawk', sizeCells: 1,
    speedFeet: 30, remainingFeet: 30, flightSpeedFeet: 0, remainingFlightFeet: 0, position: { x: n, y: 0, z: 0 } })),
  order: [3, 4].map(n => ({ combatantId: id(n), initiative: 7, currentHp: 20, maximumHp: 20, temporaryHp: 0, downStatus: null, action: true, bonusAction: true, reaction: n === 3, interaction: n === 4 })),
}

describe('saved combat', () => {
  it('accepts signed 32-bit scores and requires an explicit whole number', () => {
    for (const s of ['-2147483648', '2147483647', '0', '-2']) expect(validScore(s)).toBe(true)
    for (const s of ['', ' ', '1e2', '2.5', '-2147483649', '2147483648']) expect(validScore(s)).toBe(false)
  })
  it('allows a retry to acknowledge an earlier revision alongside the current view', () => {
    const receipt = { combat: view, revision: 3, acceptedRevision: 2 }
    expect(checkedReceipt(receipt, 2, view.id)).toEqual(view)
    expect(() => checkedReceipt(receipt, 3, view.id)).toThrow()
    expect(() => checkedReceipt(receipt, 2, id(5))).toThrow()
    expect(() => checkedReceipt({ ...receipt, revision: 2 }, 2)).toThrow()
    expect(() => checkedReceipt({ ...receipt, acceptedRevision: 4 }, 4)).toThrow()
  })
  it.each([
    { order: [view.order[0], { ...view.order[1], currentHp: 0 }] },
    { order: [view.order[0], { ...view.order[1], downStatus: 'defeated' }] },
    { order: [view.order[0], { ...view.order[1], currentHp: 0, downStatus: 'dead' }] },
    { order: [view.order[0], { ...view.order[1], currentHp: 21 }] },
    { order: [view.order[0], { ...view.order[1], temporaryHp: -1 }] },
    { order: [view.order[0], { ...view.order[1], maximumHp: 0 }] },
    { current: null }, { current: id(9) }, { phase: 'completed' }, { phase: 'draft' }, { round: 0 },
    { order: view.order.slice(1) }, { order: [...view.order].reverse() }, { order: [view.order[0], view.order[0]] },
    { order: [view.order[0], { ...view.order[1], initiative: 8 }] },
    { order: [view.order[0], { ...view.order[1], action: 1 }] },
    { combatants: [view.combatants[0], { ...view.combatants[1], remainingFeet: 100 }] },
  ])('rejects inconsistent state %#', change => {
    expect(() => checkedCombat({ ...view, ...change })).toThrow()
  })
})

describe('doors in a saved fight', () => {
  const edges = lanternTavern.mapData.edges
  const door = edges.find(e => e.kind === 'door')!
  const opened = { ...lanternTavern, mapData: { ...lanternTavern.mapData,
    edges: edges.map(e => e === door ? { ...e, state: 'open' as const } : e) } }
  it('keeps the current door states and locks', () => {
    expect(checkedCombat({ ...view, lockedDoors: [door.id] }).lockedDoors).toEqual([door.id])
    expect(checkedCombat({ ...view, document: opened }).document).toEqual(opened)
  })
  it('keeps the tavern labels after a door opens but not after a wall breaks', () => {
    expect(isTavern(opened)).toBe(true)
    expect(isTavern({ ...lanternTavern, mapData: { ...lanternTavern.mapData,
      edges: edges.map((e, i) => i ? e : { ...e, state: 'broken' as const }) } })).toBe(false)
  })
  it.each([
    { lockedDoors: undefined }, { lockedDoors: [door.id, door.id] }, { lockedDoors: [edges[0].id] },
    { lockedDoors: [id(9)] }, { document: opened, lockedDoors: [door.id] },
    { order: [view.order[0], { ...view.order[1], interaction: undefined }] },
  ])('rejects invalid locks or interactions %#', change => {
    expect(() => checkedCombat({ ...view, ...change })).toThrow()
  })
})

describe('broken terrain in a saved fight', () => {
  const { surfaces, edges, props } = lanternTavern.mapData
  const hole = { x: 3, y: 0, z: 0 }
  const crate = props.find(p => p.assetId === 'dungeon_crate')!
  const lost = edges.filter(e => e.at.x === 3 && e.at.y === 0 && e.at.z === 0)
  const document = { ...lanternTavern, mapData: { ...lanternTavern.mapData,
    surfaces: surfaces.filter(s => s.x !== 3 || s.y !== 0 || s.z !== 0),
    edges: edges.filter(e => !lost.includes(e)), props: props.filter(p => p !== crate) } }
  const wall = document.mapData.edges[0]
  const terrain = { objectHp: [{ objectId: wall.id, currentHp: 3, maximumHp: 9 }], brokenEdges: lost, brokenProps: [crate],
    collapsed: [hole], unsupported: [id(3)] }
  const fight = { ...view, document, terrain }
  it('opens while a creature still has no floor', () => expect(checkedCombat(fight)).toEqual(fight))
  it.each([
    undefined, { ...terrain, unsupported: [] }, { ...terrain, unsupported: [id(3), id(4)] }, { ...terrain, unsupported: [id(3), id(3)] },
    { ...terrain, unsupported: [id(3), id(9)] },
    { ...terrain, collapsed: [hole, hole] }, { ...terrain, collapsed: [hole, { x: 4, y: 0, z: 0 }] }, { ...terrain, collapsed: [{ x: 99, y: 0, z: 0 }] },
    { ...terrain, brokenEdges: [wall] }, { ...terrain, brokenProps: [{ ...crate, facing: 7 }] },
    { ...terrain, objectHp: [{ objectId: crate.id, currentHp: 3, maximumHp: 9 }] },
    { ...terrain, objectHp: [{ objectId: wall.id, currentHp: 0, maximumHp: 9 }] },
    { ...terrain, objectHp: [...terrain.objectHp, ...terrain.objectHp] },
  ])('rejects inconsistent terrain %#', changed => {
    expect(() => checkedCombat({ ...fight, terrain: changed })).toThrow()
  })
})

describe('saved conditions', () => {
  const focus = { id: 3, effect: { kind: 'concentrating', sourceId: id(3), targetId: id(3), concentrationId: null,
    duration: null, note: 'Hold' } }
  const linked = { id: 4, effect: { kind: 'poisoned', sourceId: id(3), targetId: id(4), concentrationId: 3,
    duration: { boundary: 'targetEnd', remaining: 2 }, note: 'Cloud' } }
  const fight = { ...view, revision: 4, conditions: [focus, linked] }
  it('retains the source, target and countdown', () => expect(checkedCombat(fight)).toEqual(fight))
  it.each([
    [linked], [focus, focus], [focus, { ...linked, id: 5 }], [focus, { ...linked, id: 2 }],
    [focus, { ...linked, effect: { ...linked.effect, targetId: id(9) } }],
    [focus, { ...linked, effect: { ...linked.effect, sourceId: id(4) } }],
    [focus, { ...linked, effect: { ...linked.effect, duration: { boundary: 'sourceStart', remaining: 0 } } }],
    [focus, { ...linked, effect: { ...linked.effect, kind: 'grappled' } }],
    [focus, { ...linked, effect: { ...linked.effect, kind: 'other' } }],
  ].map(conditions => ({ conditions })))('rejects invalid links, timers or movement %#', change => {
    expect(() => checkedCombat({ ...fight, ...change })).toThrow()
  })
})
