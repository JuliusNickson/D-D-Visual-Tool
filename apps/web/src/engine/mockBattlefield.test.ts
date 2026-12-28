import { describe, expect, it } from 'vitest'
import { sameCell } from './coordinates'
import { MOCK_BATTLEFIELD, MAP_SIZE, groupPieces } from './mockBattlefield'
import { STARTER_ASSET_FILES } from './starterAssets'

describe('mock battlefield fixture', () => {
  it('covers a 20 by 20 ground and a raised platform without leaving the map', () => {
    const ground = MOCK_BATTLEFIELD.surfaces.filter((cell) => cell.z === 0)
    expect(ground).toHaveLength(MAP_SIZE * MAP_SIZE)
    for (const cell of MOCK_BATTLEFIELD.surfaces) {
      expect(cell.x).toBeGreaterThanOrEqual(0)
      expect(cell.y).toBeGreaterThanOrEqual(0)
      expect(cell.x).toBeLessThan(MAP_SIZE)
      expect(cell.y).toBeLessThan(MAP_SIZE)
    }
    expect(MOCK_BATTLEFIELD.surfaces.some((cell) => sameCell(cell, { x: 14, y: 14, z: 1 }))).toBe(true)
  })

  it('stands each token on an authored surface and keeps presentation fields only', () => {
    for (const token of MOCK_BATTLEFIELD.tokens) {
      expect(MOCK_BATTLEFIELD.surfaces.some((cell) => sameCell(cell, token.cell))).toBe(true)
      expect(Object.keys(token).sort()).toEqual(['assetId', 'cell', 'facingYaw', 'id', 'name', 'team'])
      expect(STARTER_ASSET_FILES[token.assetId]).toBeTruthy()
    }
    expect(new Set(MOCK_BATTLEFIELD.tokens.map((token) => token.id)).size).toBe(MOCK_BATTLEFIELD.tokens.length)
  })

  it('places the stair on the ground cell that leads onto the platform', () => {
    const stairs = MOCK_BATTLEFIELD.pieces.find((piece) => piece.id === 'stairs-1')
    expect(stairs?.placement.position).toEqual([14.5, 0, 11.5])
    expect(MOCK_BATTLEFIELD.surfaces.some((cell) => sameCell(cell, { x: 14, y: 12, z: 1 }))).toBe(true)
    const door = MOCK_BATTLEFIELD.pieces.find((piece) => piece.id === 'door-7')
    expect(door?.placement.position).toEqual([7.5, 0, 7])
  })

  it('groups repeated props by asset without dropping a placement', () => {
    const groups = groupPieces(MOCK_BATTLEFIELD.pieces)
    const placed = groups.reduce((sum, group) => sum + group.placements.length, 0)
    expect(placed).toBe(MOCK_BATTLEFIELD.pieces.length)
    expect(groups.find((group) => group.assetId === 'dungeon_wall_intact')?.placements.length).toBeGreaterThan(1)
  })
})