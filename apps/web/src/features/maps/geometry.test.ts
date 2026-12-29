import { describe, expect, it } from 'vitest'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { MapTemplate } from '../../../../../shared/protocol'
import { plan, region, history, undo, edit, redo } from './floors'
import { stoneBoard } from './library'
import { geometryIssue, pieceAt, anchor, itemsAt, facingOf, footprint, nearestEdge, place, reposition, spin } from './geometry'

const at = (x: number, y: number, z = 0) => ({ x, y, z })
const origin = at(0, 0)
function slopeBoard() {
  const board = stoneBoard('Slope', 5, 5)
  board.mapData.surfaces = [at(2, 2), at(0, 2, 1), at(2, 0, 1), at(4, 2, 1), at(2, 4, 1)]
    .map(p => ({ ...p, assetId: 'dungeon_floor_stone' }))
  return board
}
function floor(doc: MapTemplate, x: number, y: number, z: number) {
  const result = plan(doc, [{ x, y }], 'Paint', z)
  if (typeof result === 'string') throw new Error(result)
  return result.next
}

describe('M2 layered terrain', () => {
  it('accepts the Rust fixture and reserves both elevations of each run', () => {
    expect(geometryIssue(lanternTavern.mapData)).toBeNull()
    for (const z of [0, 1]) expect(plan(lanternTavern, [{ x: 8, y: 7 }], 'Paint', z)).toMatch(/reserve/)
    expect(plan(lanternTavern, [{ x: 8, y: 5 }], 'Erase', 0)).toMatchObject({ removed: [] })
    const result = plan(lanternTavern, [{ x: 8, y: 6 }], 'Erase', 1)
    if (typeof result === 'string') throw new Error(result)
    expect(result.removed).toHaveLength(2)
    const h = edit(history(lanternTavern), result.next)
    expect(undo(h).current).toEqual(lanternTavern)
    expect(redo(undo(h)).current.mapData.connections).toHaveLength(0)
  })

  it('fills only the active level and supports both elevation limits', () => {
    const board = stoneBoard('Stacked', 2, 1)
    board.mapData.edges.push({ id: 'wall', at: origin, side: 'positiveX', kind: 'wall', state: 'intact' })
    expect(region(board.mapData, origin, 0)).toHaveLength(1)
    expect(region(board.mapData, origin, 1)).toHaveLength(2)
    const stack = floor(floor(board, 0, 0, 8), 0, 0, -4)
    expect(stack.mapData.surfaces).toHaveLength(4)
    for (const z of [-5, 9, 0.25]) expect(plan(board, [origin], 'Fill', z)).toMatch(/level/)
  })

  it('snaps all four edges and requires explicit replacement from either side', () => {
    expect([[0.5, 0.96], [0.98, 0.3], [0.5, 0.01], [0.1, 0.6]].map(([x, y]) => nearestEdge(x, y))).toEqual([0,1,2,3])
    const base = stoneBoard('Room', 2, 2)
    const wall = pieceAt('Wall', origin, 1, '', 'w')
    const board = place(base, wall).next
    const denied = place(board, pieceAt('Door', at(1, 0), 3, '', 'd'))
    expect(denied.error?.message).toMatch(/boundary/)
    expect(denied.next).toBe(board)
    expect(itemsAt(board.mapData, at(1, 0), 3)).toEqual([wall])
    const replaced = place(board, pieceAt('Door', origin, 1, '', wall.id)).next
    expect(replaced.mapData.edges).toMatchObject([{ id: 'w', kind: 'door', state: 'closed' }])
    expect(place(board, pieceAt('Wall', origin, 3, '', 'perimeter')).error).toBeNull()
  })

  for (const f of [0, 1, 2, 3] as const) {
    it('reserves a straight flight, both entrances and endpoints in direction ' + f, () => {
      const board = slopeBoard()
      const item = pieceAt(f % 2 ? 'Ramp' : 'Stairs', at(2, 2), f, '', 'link')
      expect(facingOf(item)).toBe(f)
      const result = place(board, item)
      expect(result.error).toBeNull()
      const [a, b, c, d] = footprint(item)
      for (const cell of [b, c]) expect(place(floor(board, cell.x, cell.y, cell.z), item).error?.message).toMatch(/middle/)
      for (const end of [a, d]) expect(place(result.next, pieceAt('Crate', end, f, '', 'block')).error?.message).toMatch(/landing/)
      expect(place(result.next, pieceAt('Door', a, f, '', 'door')).error?.message).toMatch(/entrance/)
      expect(place(result.next, pieceAt('Wall', d, spin(spin(f)), '', 'wall')).error?.message).toMatch(/entrance/)
      expect(place(result.next, { ...item, id: 'other' }).error?.message).toMatch(/reserve/)
    })
  }
  it('validates unsupported landings and slopes that exceed the elevation limit', () => {
    const board = stoneBoard('Upper', 3, 3)
    expect(place(board, pieceAt('Ramp', origin, 1, '', 'r')).error?.at).toEqual(at(2, 0, 1))
    expect(place(floor(board, 0, 0, 8), pieceAt('Stairs', at(0, 0, 8), 1, '', 's')).error?.message).toMatch(/level 8/)
  })
  it('preserves identity when moving or rotating tables and rejects collisions without changing the draft', () => {
    const board = stoneBoard('Room', 3, 2)
    const table = pieceAt('Table', origin, 0, '', 'a')
    const placed = place(board, table).next
    const rotated = reposition(table, anchor(table), 1)
    expect(footprint(rotated)).toEqual([origin, at(0, 1)])
    const moved = place(placed, reposition(rotated, at(2, 0), 1)).next
    expect(moved.mapData.props).toMatchObject([{ id: 'a', facing: 1, at: at(2, 0) }])
    expect(itemsAt(moved.mapData, at(2, 1), 0)[0].id).toBe('a')
    for (const piece of [
      pieceAt('Table', at(2, 0), 0, '', 'b'), pieceAt('Spawn', at(2, 1), 1, 'Door', 'c'),
      pieceAt('Wall', at(2, 1), 2, '', 'd'), pieceAt('Crate', at(2, 0), 1, '', 'e'),
      pieceAt('Spawn', origin, 0, '   ', 'f'),
    ]) expect(place(moved, piece).next).toBe(moved)
  })
})
