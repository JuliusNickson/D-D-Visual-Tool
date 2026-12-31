import { sameCell, type GridCell, type WorldPoint } from './coordinates'

const SURFACE_EPSILON = 0.35

export type GameplayNode = {
  userData: Record<string, unknown>
  parent: GameplayNode | null
}

export type GameplayHit = {
  cell: GridCell
  tokenId?: string
  doorId?: string
}

export type HitSample = {
  node: GameplayNode
  instanceId?: number
  point: WorldPoint
}

export type SelectableToken = {
  id: string
  cell: GridCell
}

function readCell(value: unknown): GridCell | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const { x, y, z } = record
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return null
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return null
  return { x, y, z }
}

function readSurfaces(value: unknown): GridCell[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    const cell = readCell(item)
    return cell ? [cell] : []
  })
}

/** Closest authored surface to a world hit. Elevation comes from the surface, not a rounded floor. */
export function surfaceFromHit(surfaces: readonly GridCell[], point: WorldPoint): GridCell | null {
  const x = Math.floor(point.x)
  const y = Math.floor(point.z)
  let best: GridCell | null = null
  let bestDistance = SURFACE_EPSILON
  for (const surface of surfaces) {
    if (surface.x !== x || surface.y !== y) continue
    const distance = Math.abs(point.y - surface.z)
    if (distance <= bestDistance) {
      best = surface
      bestDistance = distance
    }
  }
  return best
}

export function resolveGameplayHit(node: GameplayNode | null, instanceId: number | undefined, point: WorldPoint): GameplayHit | null {
  let current = node
  while (current) {
    const data = current.userData
    if (data.gameplay === 'ignore') return null
    if (data.gameplay === 'token') {
      const cell = readCell(data.cell)
      if (cell && typeof data.tokenId === 'string' && data.tokenId.length > 0) {
        // A wide token covers several cells. Report the one under the pointer.
        const last = typeof data.size === 'number' ? data.size - 1 : 0
        const within = (value: number, start: number) => Math.min(Math.max(Math.floor(value), start), start + last)
        return { cell: { x: within(point.x, cell.x), y: within(point.z, cell.y), z: cell.z }, tokenId: data.tokenId }
      }
    }
    if (data.gameplay === 'door') {
      const cell = readCell(data.cell)
      return cell && typeof data.doorId === 'string' ? { cell, doorId: data.doorId } : null
    }
    if (data.gameplay === 'surface') {
      if (instanceId !== undefined) {
        // Keep indices aligned even if another instance has malformed metadata.
        const cell = Array.isArray(data.surfaces) ? readCell(data.surfaces[instanceId]) : null
        return cell ? { cell } : null
      }
      const fromPoint = surfaceFromHit(readSurfaces(data.surfaces), point)
      if (fromPoint) return { cell: fromPoint }
    }
    current = current.parent
  }
  return null
}

/** Nearest gameplay hit. Decorative intersections are skipped. Camera yaw is not an input. */
export function firstResolvedHit(hits: readonly HitSample[]): GameplayHit | null {
  for (const hit of hits) {
    const resolved = resolveGameplayHit(hit.node, hit.instanceId, hit.point)
    if (resolved) return resolved
  }
  return null
}

export function selectionFromPick(
  tokens: readonly SelectableToken[],
  hit: GameplayHit | null,
): { cell: GridCell | null; tokenId: string | null } {
  if (!hit) return { cell: null, tokenId: null }
  if (hit.tokenId) {
    const token = tokens.find((candidate) => candidate.id === hit.tokenId)
    if (!token) return { cell: hit.cell, tokenId: null }
    return { cell: token.cell, tokenId: token.id }
  }
  const occupant = tokens.find((token) => sameCell(token.cell, hit.cell))
  return { cell: hit.cell, tokenId: occupant?.id ?? null }
}

export function hoverStatus(cell: GridCell | null): string {
  if (!cell) return 'No tile hovered'
  return `Hovered tile ${cell.x}, ${cell.y}, elevation ${cell.z}`
}

export function selectionStatus(
  selection: { cell: GridCell | null; tokenId: string | null },
  tokens: readonly { id: string; name: string; team: string }[],
): string {
  if (selection.tokenId) {
    const token = tokens.find((candidate) => candidate.id === selection.tokenId)
    if (token) return `Selected ${token.name} (${token.team})`
  }
  if (selection.cell) {
    return `Selected tile ${selection.cell.x}, ${selection.cell.y}, elevation ${selection.cell.z}`
  }
  return 'No selection'
}
