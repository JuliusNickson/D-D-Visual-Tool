/** Logical grid cell. x/y are horizontal, z is elevation in 5-foot ticks. */
export type GridCell = {
  x: number
  y: number
  z: number
}

export type WorldPoint = {
  x: number
  y: number
  z: number
}

/** Three.js cell center: (x + 0.5, elevation, logical y + 0.5). */
export function cellCenter(cell: GridCell): [number, number, number] {
  return [cell.x + 0.5, cell.z, cell.y + 0.5]
}

/** Center of a square of `size` cells whose smallest x and y are at `cell`. */
export function spaceCenter(cell: GridCell, size: number): [number, number, number] {
  return [cell.x + size / 2, cell.z, cell.y + size / 2]
}

/** A four-sided RingGeometry needs its first vertex at a corner, half a diagonal from center. */
export function cellOutline(tone: 'hover' | 'selected', size = 1): [number, number, number, number, number] {
  const radius = Math.SQRT1_2
  return [(size - (tone === 'hover' ? 0.1 : 0.18)) * radius, size * radius, 4, 1, Math.PI / 4]
}

export function sameCell(a: GridCell, b: GridCell): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z
}

export type CellEdge = 'positiveX' | 'negativeX' | 'positiveY' | 'negativeY'

export type Placement = {
  position: [number, number, number]
  rotationY: number
}

/** Asset origin sits on the cell top center. rotationY is radians about world up. */
export function cellPlacement(cell: GridCell, rotationY = 0): Placement {
  return { position: cellCenter(cell), rotationY }
}

/**
 * Edge assets are centered on the integer boundary.
 * Local +X runs along the edge; local +Z (glTF forward) points toward increasing coordinates.
 */
export function edgePlacement(cell: GridCell, edge: CellEdge): Placement {
  const [centerX, elevation, centerZ] = cellCenter(cell)
  switch (edge) {
    case 'positiveY':
      return { position: [centerX, elevation, cell.y + 1], rotationY: 0 }
    case 'negativeY':
      return { position: [centerX, elevation, cell.y], rotationY: Math.PI }
    case 'positiveX':
      return { position: [cell.x + 1, elevation, centerZ], rotationY: Math.PI / 2 }
    case 'negativeX':
      return { position: [cell.x, elevation, centerZ], rotationY: -Math.PI / 2 }
  }
}
