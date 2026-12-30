import { describe, expect, it } from 'vitest'
import {
  firstResolvedHit,
  hoverStatus,
  resolveGameplayHit,
  selectionFromPick,
  selectionStatus,
  surfaceFromHit,
  type GameplayNode,
} from './picking'

function node(userData: Record<string, unknown>, parent: GameplayNode | null = null): GameplayNode {
  return { userData, parent }
}

const floors = [
  { x: 14, y: 14, z: 1 },
  { x: 14, y: 14, z: 0 },
  { x: 8, y: 3, z: 0 },
]

describe('grid picking', () => {
  it('keeps an upper-surface hit from falling through to the ground', () => {
    expect(surfaceFromHit(floors, { x: 14.2, y: 1.04, z: 14.8 })).toEqual({ x: 14, y: 14, z: 1 })
    expect(surfaceFromHit(floors, { x: 14.2, y: 0.02, z: 14.2 })).toEqual({ x: 14, y: 14, z: 0 })
  })

  it('rejects a hit that is not on an authored surface', () => {
    expect(surfaceFromHit(floors, { x: 14.2, y: 4, z: 14.2 })).toBeNull()
    expect(surfaceFromHit(floors, { x: -0.2, y: 0, z: 0.2 })).toBeNull()
  })

  it('uses the instanced surface record instead of rounding the contact point', () => {
    const surface = node({ gameplay: 'surface', surfaces: floors })
    expect(resolveGameplayHit(surface, 0, { x: 0.1, y: 0, z: 0.1 })).toEqual({ cell: floors[0] })
  })

  it('reports the cell of a wide token under the pointer, and never one outside it', () => {
    const token = node({ gameplay: 'token', tokenId: 'ogre', cell: { x: 3, y: 5, z: 1 }, size: 2 })
    const hit = (x: number, z: number) => resolveGameplayHit(token, undefined, { x, y: 1, z })?.cell
    expect(hit(3.2, 5.9)).toEqual({ x: 3, y: 5, z: 1 })
    expect(hit(4.7, 6.1)).toEqual({ x: 4, y: 6, z: 1 })
    expect(hit(5.01, 4.99)).toEqual({ x: 4, y: 5, z: 1 })
    const single = node({ gameplay: 'token', tokenId: 'hero', cell: { x: 3, y: 5, z: 1 } })
    expect(resolveGameplayHit(single, undefined, { x: 4.2, y: 1.4, z: 6.3 })?.cell).toEqual({ x: 3, y: 5, z: 1 })
  })

  it('never shifts instance IDs or picks a parent through an ignored object', () => {
    const surface = node({ gameplay: 'surface', surfaces: [null, floors[0]] })
    const point = { x: 14.5, y: 1, z: 14.5 }
    expect(resolveGameplayHit(surface, 0, point)).toBeNull()
    expect(resolveGameplayHit(surface, 1, point)).toEqual({ cell: floors[0] })
    expect(resolveGameplayHit(node({ gameplay: 'ignore' }, surface), 1, point)).toBeNull()
  })

  it('resolves the same world hit for every camera yaw because yaw is not an input', () => {
    const surface = node({ gameplay: 'surface', surfaces: floors })
    const point = { x: 8.9, y: 0.01, z: 3.1 }
    const first = resolveGameplayHit(surface, undefined, point)
    const second = resolveGameplayHit(surface, undefined, point)
    expect(first).toEqual({ cell: { x: 8, y: 3, z: 0 } })
    expect(second).toEqual(first)
  })

  it('prefers the nearest gameplay hit and skips decorative meshes', () => {
    const decor = node({ gameplay: 'ignore' })
    const tokenMesh = node({})
    const token = node({ gameplay: 'token', tokenId: 'sentry', cell: { x: 14, y: 14, z: 1 } })
    tokenMesh.parent = token
    const floor = node({ gameplay: 'surface', surfaces: floors })
    const hit = firstResolvedHit([
      { node: decor, point: { x: 14.5, y: 1.2, z: 14.5 } },
      { node: tokenMesh, point: { x: 14.5, y: 0.4, z: 14.5 } },
      { node: floor, instanceId: 1, point: { x: 14.5, y: 0, z: 14.5 } },
    ])
    expect(hit).toEqual({ cell: { x: 14, y: 14, z: 1 }, tokenId: 'sentry' })
  })

  it('selects the occupant of a clicked cell and clears when the click misses', () => {
    const tokens = [
      { id: 'warden', cell: { x: 8, y: 3, z: 0 } },
      { id: 'sentry', cell: { x: 14, y: 14, z: 1 } },
    ]
    expect(selectionFromPick(tokens, { cell: { x: 8, y: 3, z: 0 } })).toEqual({
      cell: { x: 8, y: 3, z: 0 },
      tokenId: 'warden',
    })
    expect(selectionFromPick(tokens, { cell: { x: 14, y: 14, z: 1 }, tokenId: 'sentry' }).tokenId).toBe('sentry')
    expect(selectionFromPick(tokens, { cell: { x: 1, y: 1, z: 0 } })).toEqual({
      cell: { x: 1, y: 1, z: 0 },
      tokenId: null,
    })
    expect(selectionFromPick(tokens, null)).toEqual({ cell: null, tokenId: null })
    expect(selectionFromPick(tokens, { cell: { x: 1, y: 1, z: 0 }, tokenId: 'missing' })).toEqual({
      cell: { x: 1, y: 1, z: 0 },
      tokenId: null,
    })
  })

  it('describes hover and selection in text', () => {
    expect(hoverStatus(null)).toBe('No tile hovered')
    expect(hoverStatus({ x: 8, y: 3, z: 0 })).toBe('Hovered tile 8, 3, elevation 0')
    expect(selectionStatus({ cell: null, tokenId: null }, [])).toBe('No selection')
    expect(
      selectionStatus({ cell: { x: 8, y: 3, z: 0 }, tokenId: 'warden' }, [{ id: 'warden', name: 'Warden', team: 'ally' }]),
    ).toBe('Selected Warden (ally)')
    expect(selectionStatus({ cell: { x: 4, y: 6, z: 0 }, tokenId: null }, [])).toBe('Selected tile 4, 6, elevation 0')
  })
})
