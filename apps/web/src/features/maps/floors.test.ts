import { describe, expect, it } from 'vitest'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import { region, edit, undo, redo, plan, line, history } from './floors'
import { stoneBoard } from './library'
import { validDraft, portable } from './drafts'

const origin = { x: 0, y: 0 }
describe('ground tools', () => {
  it('fills only four-connected matching cells and respects a barrier from either side', () => {
    const m = stoneBoard('Hall', 3, 2).mapData
    m.surfaces = m.surfaces.filter(s => s.x === s.y || (s.y === 0 && s.x === 2))
    expect(region(m, origin)).toEqual([origin])
    m.surfaces = []
    m.edges = [0, 1].map(y => ({ at: { x: 1, y, z: 0 }, kind: 'door', state: 'closed', side: 'negativeX', id: String(y) }))
    expect(region(m, origin)).toHaveLength(2)
    expect(region(m, { x: 2, y: 1 })).toHaveLength(4)
    m.edges[0].state = 'open'
    expect(region(m, origin)).toHaveLength(6)
  })
  it('interpolates a fast stroke, ignores repeats and rejects the entire invalid stroke', () => {
    const doc = stoneBoard('Hall', 40, 2)
    const cells = line(origin, { x: 39, y: 1 })
    const result = plan(doc, [...cells, origin], 'Erase')
    expect(result).toMatchObject({ cells, removed: [] })
    expect(plan(doc, [...cells, { x: 40, y: 1 }], 'Erase')).toEqual('Outside the board.')
    expect(doc.mapData.surfaces).toHaveLength(80)
    expect(plan(lanternTavern, [{ x: 8, y: 7 }], 'Paint')).toMatch(/reserve/)
  })
  it('removes support and dependents atomically and preserves elevated floors', () => {
    const result = plan(lanternTavern, [origin, { x: 4, y: 5 }, { x: 8, y: 8 }, { x: 5, y: 8 }], 'Erase')
    if (typeof result === 'string') throw new Error(result)
    expect(result.removed).toHaveLength(5)
    expect(result.next.mapData.props).toHaveLength(2)
    expect(result.next.mapData.connections).toHaveLength(1)
    expect(result.next.mapData.spawns.map(s => s.label)).toEqual(['Lookout'])
    expect(result.next.mapData.surfaces.filter(s => s.z === 2)).toHaveLength(12)
    const h = edit(history(lanternTavern), result.next)
    expect(undo(h).current).toBe(lanternTavern)
    expect(redo(undo(h)).current).toBe(result.next)
    expect(edit(undo(h), result.next).future).toHaveLength(0)
  })
  it('bounds history to 100 edits', () => {
    let h = history(lanternTavern)
    for (let i = 0; i < 105; i++) h = edit(h, { ...lanternTavern, name: String(i) })
    expect(h.past).toHaveLength(100)
    expect(h.past[0].name).toBe('4')
  })
})

describe('recovery validation', () => {
  const doc = stoneBoard('', 1, 1)
  doc.mapData.surfaces = []
  const draft = { version: 1, id: '00000000-0000-4000-8000-000000000123', base: null, sequence: 1, updated: 1, document: doc }
  it('accepts empty boards and stacked maps', () => {
    expect(validDraft(draft)).toBe(true)
    expect(portable(lanternTavern)).toBe(true)
  })
  it('rejects unsupported versions, malformed metadata, positions and assets', () => {
    expect(validDraft({ ...draft, version: 2 })).toBe(false)
    expect(validDraft({ ...draft, base: { id: 'bad', revision: 0 } })).toBe(false)
    expect(validDraft({ ...draft, token: 'unexpected' })).toBe(false)
    const m = stoneBoard('Hall', 1, 1)
    m.mapData.surfaces[0].x = 1
    expect(portable(m)).toBe(false)
    expect(portable({ ...doc, mapData: { ...doc.mapData, props: [{ assetId: 'unknown' }] } })).toBe(false)
  })
})
