import type { MapTemplate, EdgeState } from '../../../../shared/protocol'
import { cellPlacement, edgePlacement, type Placement } from './coordinates'
import { groupPieces, type MockPiece } from './mockBattlefield'
import type { StarterAssetId } from './starterAssets'
import type { SceneData } from './sceneData'

const variants: Record<EdgeState, StarterAssetId> = {
  intact: 'dungeon_wall_intact', broken: 'dungeon_wall_broken',
  closed: 'dungeon_door_closed', open: 'dungeon_door_open',
}

// Only project validated documents. Decorative timber belongs to the tavern layout.
export function templateScene({ mapData: map }: MapTemplate, level: number | null, tavern = false): SceneData {
  const visible = (z: number) => level === null || level === z
  const surfaces = map.surfaces.filter(s => visible(s.z))
  const pieces: MockPiece[] = map.edges.filter(e => visible(e.at.z)).map(e => ({
    id: e.id, assetId: variants[e.state], placement: edgePlacement(e.at, e.side),
  }))
  const tables: Placement[] = []
  const ramps: Placement[] = []
  for (const { id, kind, lower, upper } of map.connections) {
    if (!visible(lower.z)) continue
    const yaw = Math.atan2(upper.x - lower.x, upper.y - lower.y)
    const placement = cellPlacement(lower, yaw)
    if (kind === 'stairs') pieces.push({ id, assetId: 'dungeon_stairs_up', placement })
    else ramps.push(placement)
  }
  for (const { id, at, assetId, facing } of map.props) {
    if (!visible(at.z)) continue
    const placement = cellPlacement(at, facing * Math.PI / 2)
    if (assetId === 'dungeon_crate') pieces.push({ id, assetId, placement })
    else {
      placement.position[facing % 2 === 0 ? 0 : 2] += 0.5
      tables.push(placement)
    }
  }
  return {
    mode: 'template',
    title: `${map.width} × ${map.height}  ·  ${surfaces.length} ${surfaces.length === 1 ? 'SURFACE' : 'SURFACES'}`,
    notice: 'Read-only template',
    mapSize: map.width,
    surfaces, floorPlacements: surfaces.map(s => cellPlacement(s)),
    pieceGroups: groupPieces(pieces), tokens: [], blocked: [],
    template: {
      height: map.height, visibleLevel: level, tavern,
      tables, ramps, spawns: map.spawns.filter(s => visible(s.at.z)),
    },
  }
}
