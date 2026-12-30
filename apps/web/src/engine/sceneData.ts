import { cellPlacement, type GridCell, type Placement } from './coordinates'
import { MOCK_BATTLEFIELD, MOCK_NOTICE, type PieceGroup } from './mockBattlefield'
import { STARTER_ASSET_FILES, type StarterAssetId } from './starterAssets'
import type { MapSpawn, MapView, TokenView } from '../../../../shared/protocol'

export type TemplateDetails = {
  tavern: boolean
  height: number
  visibleLevel: number | null
  tables: Placement[]
  ramps: Placement[]
  spawns: MapSpawn[]
}

export type SceneToken = {
  id: string
  name: string
  team: 'ally' | 'enemy'
  role: string
  /** For a wide token this is the cell with the smallest x and y. */
  cell: GridCell
  /** Width in cells. Omit for one. */
  size?: number
  facingYaw: number
  assetId: StarterAssetId
  controllable: boolean
  /** Server-confirmed cells ending at `cell`. A new list is walked once; an empty one snaps. Omit to glide directly. */
  route?: readonly GridCell[]
  /** On a floor that is not shown. A walk in progress stays visible until it arrives. */
  hidden?: boolean
}

export type SceneData = {
  mode: 'preview' | 'live' | 'template'
  template?: TemplateDetails
  title: string
  notice: string
  mapSize: number
  surfaces: GridCell[]
  floorPlacements: Placement[]
  pieceGroups: PieceGroup[]
  blocked: GridCell[]
  tokens: SceneToken[]
}

export function isStarterAssetId(id: string): id is StarterAssetId {
  return id in STARTER_ASSET_FILES
}

export function previewScene(): SceneData {
  return {
    mode: 'preview',
    title: '20 × 20 LOCAL MOCK',
    notice: MOCK_NOTICE,
    mapSize: 20,
    surfaces: MOCK_BATTLEFIELD.surfaces,
    floorPlacements: MOCK_BATTLEFIELD.floorPlacements,
    pieceGroups: MOCK_BATTLEFIELD.pieceGroups,
    blocked: [],
    tokens: MOCK_BATTLEFIELD.tokens.map((token) => ({
      id: token.id,
      name: token.name,
      team: token.team,
      role: token.team,
      cell: token.cell,
      facingYaw: token.facingYaw,
      assetId: token.assetId,
      controllable: false,
    })),
  }
}

function floorCells(map: MapView): GridCell[] {
  const cells: GridCell[] = []
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) cells.push({ x, y, z: map.elevation })
  }
  return cells
}

export function liveScene(map: MapView, tokens: readonly TokenView[]): SceneData {
  if (!isStarterAssetId(map.floorAssetId)) {
    throw new Error(`Unsupported floor asset: ${map.floorAssetId}`)
  }
  const surfaces = floorCells(map)
  return {
    mode: 'live',
    title: `${map.width} × ${map.height} LIVE ROOM`,
    notice: 'Server snapshot. Movement is confirmed by the room.',
    mapSize: map.width,
    surfaces,
    floorPlacements: surfaces.map((cell) => cellPlacement(cell)),
    pieceGroups: [],
    blocked: map.blocked.map((cell) => ({ x: cell.x, y: cell.y, z: cell.z })),
    tokens: tokens.map((token) => {
      if (!isStarterAssetId(token.assetId)) throw new Error(`Unsupported token asset: ${token.assetId}`)
      return {
        id: token.entityId,
        name: token.name,
        team: token.controllable ? 'ally' : 'enemy',
        role: token.controllable ? 'controllable' : 'not controllable',
        cell: { x: token.position.x, y: token.position.y, z: token.position.z },
        facingYaw: 0,
        assetId: token.assetId,
        controllable: token.controllable,
      }
    }),
  }
}
