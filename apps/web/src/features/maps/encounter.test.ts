import { describe, expect, it } from 'vitest'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import { changes } from './encounter'

describe('encounter comparison', () => {
  it('matches by identity even when every array changes order', () => {
    const reordered = structuredClone(lanternTavern)
    const { edges, surfaces, spawns, connections, props } = reordered.mapData
    for (const items of [edges, surfaces, spawns, connections, props]) items.reverse()
    expect(changes(lanternTavern, reordered)).toEqual([])
  })
  it('reports moved, changed, removed and added pieces without changing the original', () => {
    const edited = structuredClone(lanternTavern)
    const m = edited.mapData
    m.edges[0].state = 'broken'
    m.props[0].at.x++
    m.spawns[0].label = 'Arrival'
    m.props.pop()
    m.connections[0].kind = 'ramp'
    m.surfaces.push({ ...m.surfaces[0], z: 4 })
    const rows = changes(lanternTavern, edited)
    expect(rows).toHaveLength(6)
    expect(rows).toContainEqual({ id: '0,0,4', from: undefined, to: 'Floor (0,0,4)' })
    expect(rows.filter(r => r.to === undefined)).toHaveLength(1)
    expect(rows.find(r => r.id === m.props[0].id)).toMatchObject({
      from: expect.stringContaining('Crate (2,2,0)'), to: expect.stringContaining('Crate (3,2,0)'),
    })
    expect(lanternTavern.mapData.edges[0].state).toBe('intact')
  })
})
