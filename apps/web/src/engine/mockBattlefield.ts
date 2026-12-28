// Temporary client fixture for the M1 preview.
// Replace with a server snapshot. This module stores no combat rules, costs, or permissions.
import { cellPlacement, edgePlacement, type GridCell, type Placement } from './coordinates'
import { type StarterAssetId } from './starterAssets'

export const MAP_SIZE = 20
export const MOCK_NOTICE = 'Local mock preview. Not server state.'

export type TokenTeam = 'ally' | 'enemy'

export type MockToken = {
  id: string
  name: string
  team: TokenTeam
  cell: GridCell
  facingYaw: number
  assetId: StarterAssetId
}

export type MockPiece = {
  id: string
  assetId: StarterAssetId
  placement: Placement
}

export type PieceGroup = {
  assetId: StarterAssetId
  placements: Placement[]
}

export type MockBattlefield = {
  surfaces: GridCell[]
  floorPlacements: Placement[]
  pieces: MockPiece[]
  pieceGroups: PieceGroup[]
  tokens: MockToken[]
}

function groundCells(): GridCell[] {
  const cells: GridCell[] = []
  for (let y = 0; y < MAP_SIZE; y += 1) {
    for (let x = 0; x < MAP_SIZE; x += 1) cells.push({ x, y, z: 0 })
  }
  return cells
}

function platformCells(): GridCell[] {
  const cells: GridCell[] = []
  for (let y = 12; y <= 16; y += 1) {
    for (let x = 12; x <= 16; x += 1) cells.push({ x, y, z: 1 })
  }
  return cells
}

function wallPieces(): MockPiece[] {
  const intact = [4, 5, 6, 8, 9].map((x) => ({
    id: `wall-${x}`,
    assetId: 'dungeon_wall_intact' as const,
    placement: edgePlacement({ x, y: 6, z: 0 }, 'positiveY'),
  }))
  const balcony = [12, 13, 14, 15, 16].map((x) => ({
    id: `balcony-wall-${x}`,
    assetId: 'dungeon_wall_intact' as const,
    placement: edgePlacement({ x, y: 16, z: 1 }, 'positiveY'),
  }))
  return [
    ...intact,
    { id: 'door-7', assetId: 'dungeon_door_closed', placement: edgePlacement({ x: 7, y: 6, z: 0 }, 'positiveY') },
    { id: 'wall-broken-10', assetId: 'dungeon_wall_broken', placement: edgePlacement({ x: 10, y: 6, z: 0 }, 'positiveY') },
    ...balcony,
    { id: 'stairs-1', assetId: 'dungeon_stairs_up', placement: cellPlacement({ x: 14, y: 11, z: 0 }) },
    { id: 'crate-1', assetId: 'dungeon_crate', placement: cellPlacement({ x: 5, y: 4, z: 0 }) },
  ]
}

export function groupPieces(pieces: readonly MockPiece[]): PieceGroup[] {
  const order: StarterAssetId[] = []
  const grouped = new Map<StarterAssetId, Placement[]>()
  for (const piece of pieces) {
    const existing = grouped.get(piece.assetId)
    if (existing) existing.push(piece.placement)
    else {
      order.push(piece.assetId)
      grouped.set(piece.assetId, [piece.placement])
    }
  }
  return order.map((assetId) => ({ assetId, placements: grouped.get(assetId) ?? [] }))
}

export function createMockBattlefield(): MockBattlefield {
  const surfaces = [...groundCells(), ...platformCells()]
  const pieces = wallPieces()
  return {
    surfaces,
    floorPlacements: surfaces.map((cell) => cellPlacement(cell)),
    pieces,
    pieceGroups: groupPieces(pieces),
    tokens: [
      {
        id: 'warden',
        name: 'Warden',
        team: 'ally',
        cell: { x: 8, y: 3, z: 0 },
        facingYaw: 0,
        assetId: 'token_base_generic',
      },
      {
        id: 'sentry',
        name: 'Sentry',
        team: 'enemy',
        cell: { x: 14, y: 14, z: 1 },
        facingYaw: Math.PI,
        assetId: 'token_base_generic',
      },
    ],
  }
}

export const MOCK_BATTLEFIELD = createMockBattlefield()

export function mockAssetIds(): StarterAssetId[] {
  const ids = new Set<StarterAssetId>(['dungeon_floor_stone'])
  for (const piece of MOCK_BATTLEFIELD.pieces) ids.add(piece.assetId)
  for (const token of MOCK_BATTLEFIELD.tokens) ids.add(token.assetId)
  return [...ids]
}
