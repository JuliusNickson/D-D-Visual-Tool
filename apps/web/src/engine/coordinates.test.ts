import { describe, expect, it } from 'vitest'
import { cellCenter, cellPlacement, edgePlacement, sameCell } from './coordinates'

describe('grid coordinates', () => {
  it('centers a cell in Three.js with elevation on Y', () => {
    expect(cellCenter({ x: 0, y: 0, z: 0 })).toEqual([0.5, 0, 0.5])
    expect(cellCenter({ x: 3, y: 5, z: 1 })).toEqual([3.5, 1, 5.5])
  })

  it('places a positive-Y edge on the far boundary, running along X', () => {
    expect(edgePlacement({ x: 4, y: 6, z: 0 }, 'positiveY')).toEqual({
      position: [4.5, 0, 7],
      rotationY: 0,
    })
  })

  it('turns a positive-X edge so the asset length follows logical Y', () => {
    expect(edgePlacement({ x: 4, y: 6, z: 1 }, 'positiveX')).toEqual({
      position: [5, 1, 6.5],
      rotationY: Math.PI / 2,
    })
    expect(edgePlacement({ x: 4, y: 6, z: 1 }, 'negativeX')).toEqual({
      position: [4, 1, 6.5],
      rotationY: -Math.PI / 2,
    })
  })

  it('keeps a cell placement on the authored elevation', () => {
    expect(cellPlacement({ x: 14, y: 11, z: 0 })).toEqual({
      position: [14.5, 0, 11.5],
      rotationY: 0,
    })
    expect(sameCell({ x: 1, y: 2, z: 0 }, { x: 1, y: 2, z: 1 })).toBe(false)
  })
})
