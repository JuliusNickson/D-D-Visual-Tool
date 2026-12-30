import { describe, expect, it } from 'vitest'
import { RingGeometry } from 'three'
import { cellCenter, cellOutline, cellPlacement, edgePlacement, sameCell, spaceCenter } from './coordinates'

describe('grid coordinates', () => {
  it.each(['hover', 'selected'] as const)('aligns the %s outline to all four cell corners', tone => {
    const ring = new RingGeometry(...cellOutline(tone)).rotateX(-Math.PI / 2)
    ring.translate(...cellCenter({ x: 5, y: 6, z: 1 }))
    const vertices = ring.getAttribute('position')
    const points = Array.from({ length: vertices.count }, (_, i) => [vertices.getX(i), vertices.getZ(i)])
    expect(points).toEqual(expect.arrayContaining([[5, 6], [6, 6], [5, 7], [6, 7]]))
    ring.dispose()
  })

  it.each([1, 2, 4])('outlines a %i-wide space with its smallest corner at the cell', size => {
    const ring = new RingGeometry(...cellOutline('selected', size)).rotateX(-Math.PI / 2)
    ring.translate(...spaceCenter({ x: 5, y: 6, z: 1 }, size))
    ring.computeBoundingBox()
    const { min, max } = ring.boundingBox!
    for (const [actual, expected] of [[min.x, 5], [min.z, 6], [max.x, 5 + size], [max.z, 6 + size]])
      expect(actual).toBeCloseTo(expected)
    ring.dispose()
  })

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
