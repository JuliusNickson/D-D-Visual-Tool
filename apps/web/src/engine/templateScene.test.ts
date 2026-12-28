import { describe, expect, it } from 'vitest'
import { lanternTavern } from '../../../../shared/lantern-tavern'
import { MAP_SCHEMA_VERSION } from '../../../../shared/protocol'
import { templateScene } from './templateScene'

describe('Rust template projection', () => {
  it('preserves stacked floor indices and the stair gap', () => {
    expect(lanternTavern.schemaVersion).toBe(MAP_SCHEMA_VERSION)
    const scene = templateScene(lanternTavern, null)
    expect(scene.surfaces).toHaveLength(132)
    expect(scene.tokens).toEqual([])
    expect(scene.floorPlacements.filter(({ position: [x, , y] }) => x === 8.5 && y === 7.5)).toHaveLength(0)
    expect(scene.floorPlacements.filter(({ position: [x, , y] }) => x === 8.5 && y === 5.5)
      .map(({ position }) => position[1])).toEqual([0])
    expect(scene.floorPlacements.filter(({ position: [x, , y] }) => x === 8.5 && y === 4.5)
      .map(({ position }) => position[1])).toEqual([0, 2])
    expect(scene.pieceGroups.find(g => g.assetId === 'dungeon_stairs_up')?.placements)
      .toEqual([{ position: [8.5, 0, 8.5], rotationY: Math.PI }, { position: [8.5, 1, 6.5], rotationY: Math.PI }])
    expect(scene.pieceGroups.find(g => g.assetId === 'dungeon_door_closed')?.placements)
      .toEqual([{ position: [5.5, 0, 10], rotationY: 0 }])
  })

  it('filters the entire layer and centers rotated tables', () => {
    const ground = templateScene(lanternTavern, 0)
    expect(ground.surfaces).toHaveLength(119)
    expect(ground.template?.tables.map(t => t.position)).toEqual([[4, 0, 5.5], [6.5, 0, 3]])
    const landing = templateScene(lanternTavern, 1)
    expect(landing.floorPlacements.map(t => t.position)).toEqual([[8.5, 1, 6.5]])
    expect(landing.pieceGroups.map(g => g.assetId)).toEqual(['dungeon_stairs_up'])
    const balcony = templateScene(lanternTavern, 2)
    expect(balcony.surfaces).toHaveLength(12)
    expect(balcony.template?.tables).toEqual([])
    expect(balcony.template?.spawns.map(s => s.label)).toEqual(['Lookout'])
    expect(balcony.pieceGroups.map(g => g.assetId)).toEqual(['dungeon_wall_intact'])
  })

  it('projects ramps and initial edge variants without mutating the fixture', () => {
    const copy = structuredClone(lanternTavern)
    copy.mapData.connections[0].kind = 'ramp'
    copy.mapData.edges[0].state = 'broken'
    const scene = templateScene(copy, null)
    expect(scene.template?.ramps[0].rotationY).toBe(Math.PI)
    expect(scene.pieceGroups.some(g => g.assetId === 'dungeon_wall_broken')).toBe(true)
    expect(lanternTavern.mapData.connections[0].kind).toBe('stairs')
  })
})
