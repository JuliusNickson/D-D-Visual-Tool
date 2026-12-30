import { describe, expect, it } from 'vitest'
import type { WalkPoint, WalkView } from '../../../../../shared/protocol'
import { checkedMove, checkedPreview, checkedView, costTo } from './walks'

const id = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const at = (x: number, y: number, z: number, costFeet: number): WalkPoint => ({ cell: { x, y, z }, costFeet })
const ground = { x: 8, y: 3, z: 0 }
const balcony = { x: 8, y: 3, z: 2 }
const view: WalkView = {
  id, revision: 1, scenario: 'lantern_tavern', position: { x: 8, y: 8, z: 0 }, remainingFeet: 30,
  reachable: [at(8, 3, 0, 30), at(8, 6, 1, 10), at(8, 4, 2, 20), at(8, 3, 2, 25)],
}
const path = [at(8, 8, 0, 0), at(8, 6, 1, 10), at(8, 4, 2, 20), at(8, 3, 2, 25)]
const moved = { ...view, revision: 2, position: balcony, remainingFeet: 5, reachable: [at(9, 3, 2, 5)] }

describe('walk responses', () => {
  it('keeps stacked floors apart and leaves the origin out', () => {
    expect(checkedView(view, id)).toEqual(view)
    expect(costTo(view, ground)).toBe(30)
    expect(costTo(view, balcony)).toBe(25)
    expect(costTo(view, { x: 8, y: 3, z: 1 })).toBeUndefined()
    expect(costTo(view, view.position)).toBeUndefined()
  })

  it.each([
    ['another walk', { ...view, id: other }],
    ['revision zero', { ...view, revision: 0 }],
    ['an unknown scenario', { ...view, scenario: 'keep' }],
    ['a negative allowance', { ...view, remainingFeet: -5 }],
    ['a position without a floor', { ...view, position: { x: 8, y: 3, z: 1 } }],
    ['a duplicate tile', { ...view, reachable: [at(8, 3, 2, 25), at(8, 3, 2, 30)] }],
    ['the origin as a destination', { ...view, reachable: [at(8, 8, 0, 5)] }],
    ['a cost above the allowance', { ...view, reachable: [at(8, 3, 2, 35)] }],
    ['a free tile', { ...view, reachable: [at(8, 3, 2, 0)] }],
    ['a tile at zero movement', { ...view, remainingFeet: 0 }],
    ['a missing list', { ...view, reachable: null }],
  ])('rejects %s', (_, value) => expect(() => checkedView(value, id)).toThrow())

  it('accepts only the route for this walk, revision and destination', () => {
    expect(checkedPreview({ id, revision: 1, path }, view, balcony).path).toEqual(path)
    for (const bad of [
      { id: other, revision: 1, path },
      { id, revision: 2, path },
      { id, revision: 1, path: [] },
      { id, revision: 1, path: path.slice(1) },
      { id, revision: 1, path: path.slice(0, -1) },
      { id, revision: 1, path: [...path.slice(0, -1), at(8, 3, 2, 30)] },
      { id, revision: 1, path: [path[0], path[2], path[1], path[3]] },
    ]) expect(() => checkedPreview(bad, view, balcony)).toThrow()
    expect(() => checkedPreview({ id, revision: 1, path }, view, ground)).toThrow()
  })

  it.each([
    ['an incorrect stair cost', at(8, 6, 1, 5)],
    ['an unlisted intermediate tile', at(7, 8, 0, 10)],
  ] as const)('rejects %s even when the destination and total are correct', (_, point) => {
    const bad = [path[0], point, path[2], path[3]]
    expect(() => checkedPreview({ id, revision: 1, path: bad }, view, balcony)).toThrow('Unexpected route.')
    expect(() => checkedMove({ path: bad, view: moved }, view, balcony)).toThrow('Unexpected route.')
  })

  it('accepts a move only when position, revision and allowance agree with its route', () => {
    expect(checkedMove({ path, view: moved }, view, balcony).view).toEqual(moved)
    for (const change of [{ revision: 1 }, { revision: 3 }, { remainingFeet: 10 }, { position: ground }, { id: other }])
      expect(() => checkedMove({ path, view: { ...moved, ...change } }, view, balcony)).toThrow()
  })
})
