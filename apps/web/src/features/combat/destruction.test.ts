import { describe, expect, it } from 'vitest'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { CombatView, MapCell, MapEdge } from '../../../../../shared/protocol'
import { coord } from '../maps/geometry'
import { consequences, damageAdvice, landingOptions, presets, standing, toggleSquare } from './destruction'
import { checkedTerrain, untouched } from './terrain'

const at = (x: number, y: number, z = 0) => ({ x, y, z })
const edge: MapEdge = { id: 'door', at: at(8, 3), kind: 'door', state: 'closed', side: 'positiveX' }
const view: CombatView = {
  id: 'fight', templateId: 'map', revision: 8, sourceRevision: 1, phase: 'active', round: 1, current: 'big',
  order: [], conditions: [], lockedDoors: [], terrain: untouched,
  document: { ...lanternTavern, mapData: { ...lanternTavern.mapData, edges: [edge] } },
  combatants: [at(8, 2, 2), at(8, 3)].map((position, i) => ({
    id: i ? 'small' : 'big', name: 'Mage', kind: 'player', emblem: 'hawk', position, sizeCells: i ? 1 : 2,
    speedFeet: 30, remainingFeet: 30, flightSpeedFeet: 0, remainingFlightFeet: 0,
  })),
}

describe('DM terrain preview', () => {
  it('offers fixed durability values and checks typed damage and save guidance', () => {
    expect(presets.map(([, hp]) => hp)).toEqual([20, 50, 30, 2, 3, 4, 5, 5, 10, 18, 27])
    for (const kind of ['poison', 'psychic']) expect(damageAdvice(kind, 'strength')).toBeTruthy()
    for (const save of ['strength', 'dexterity', '']) expect(damageAdvice('fire', save)).toBe('')
    for (const save of ['wisdom', 'intelligence', 'constitution', 'charisma']) expect(damageAdvice('', save)).toBeTruthy()
  })

  it('distinguishes levels and checks the whole footprint without adding already pending falls', () => {
    const cells = [at(9, 3, 2)]
    expect(consequences(view, cells).creatures.map(c => c.id)).toEqual(['big'])
    expect(consequences({ ...view, terrain: { ...untouched, unsupported: ['big'] } }, cells).creatures).toEqual([])
    expect(consequences(view, [at(8, 3)]).creatures.map(c => c.id)).toEqual(['small'])
  })

  it('drops a table on losing either square but needs both sides of an interior edge', () => {
    expect(consequences(view, [at(4, 5)]).objects[0]).toMatchObject({ assetId: 'table_placeholder' })
    expect(consequences(view, [at(8, 3)]).objects).toEqual([])
    expect(consequences(view, [at(8, 3), at(9, 3)]).objects).toEqual([edge])
    const broken = { ...edge, kind: 'wall' as const, state: 'broken' as const }
    expect(standing({ ...view, document: { ...view.document, mapData: { ...view.document.mapData, edges: [broken] } } })).not.toContain(broken)
  })

  it('toggles unique coordinates and rejects missing squares, stairs, the last floor and over-limit requests', () => {
    const surface = view.document.mapData.surfaces[0]
    const first = toggleSquare(view, [], surface)
    expect(first).toEqual({ revision: 8, cells: [at(surface.x, surface.y, surface.z)] })
    expect(toggleSquare(view, first.cells, surface).cells).toEqual([])
    for (const square of [at(-1, 3), at(8, 4, 2), at(8, 8)]) expect(toggleSquare(view, [], square).problem).toBeTruthy()
    const full = { ...view, terrain: { ...untouched, collapsed: Array<MapCell>(256).fill(at(0, 0)) } }
    expect(toggleSquare(full, [], surface).problem).toContain('256')
    const last = { ...view, document: { ...view.document, mapData: { ...view.document.mapData, surfaces: [surface] } } }
    expect(toggleSquare(last, [], surface).problem).toContain('one floor')
  })

  it('validates links against the surviving objects and squares before rendering', () => {
    const objectId = lanternTavern.mapData.props[0].id
    const link = { objectId, cells: [at(8, 3, 2)] }
    const check = (breakTriggers: unknown) => checkedTerrain({ ...untouched, breakTriggers }, lanternTavern)
    expect(check([link]).breakTriggers).toEqual([link])
    expect(() => check([link, link])).toThrow()
    expect(() => check([{ ...link, objectId: 'unknown' }])).toThrow()
    expect(() => check([{ ...link, cells: [at(0, 0, 8)] }])).toThrow()
    expect(() => check([{ ...link, cells: [] }])).toThrow()
  })

  it('checks full landing areas, occupants, standing props and internal door edges', () => {
    const pending = { ...view, terrain: { ...untouched, unsupported: ['big'] } }
    const options = landingOptions(pending, 'big').map(coord)
    expect(options).toContain('0,0,0')
    expect(options).not.toContain('1,1,0')
    expect(options).not.toContain('7,2,0')
    expect(options).not.toContain('11,9,0')
    const solo = { ...pending, combatants: [view.combatants[0]] }
    expect(landingOptions(solo, 'big').map(coord)).not.toContain('8,3,0')
    expect(landingOptions(view, 'small')).toEqual([])
  })
})
