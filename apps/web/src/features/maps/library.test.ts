import { describe, it, expect } from 'vitest'
import { stoneBoard } from './library'
import { templateScene } from '../../engine/templateScene'

describe('library boards', () => {
  it('fills a rectangular floor without tavern decorations', () => {
    const scene = templateScene(stoneBoard('Hall', 40, 1), null)
    expect(scene.surfaces).toHaveLength(40)
    expect(scene.surfaces.at(-1)).toMatchObject({ x: 39, y: 0, z: 0 })
    expect(scene.template?.tavern).toBe(false)
    expect(scene.template?.height).toBe(1)
  })
  it('rejects invalid dimensions before allocating the board', () => {
    for (const n of [-1, 0, 1.1, 41, Infinity, NaN]) {
      expect(() => stoneBoard('Hall', n, 40)).toThrow()
      expect(() => stoneBoard('Hall', 40, n)).toThrow()
    }
  })
})
