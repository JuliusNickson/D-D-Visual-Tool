import type { EdgeSide, MapCell, MapConnection, MapData, MapEdge, MapProp, MapSpawn, MapTemplate } from '../../../../../shared/protocol'
import { inside, type Tool } from './floors'

export const catalog = ['Wall', 'Door', 'Stairs', 'Ramp', 'Crate', 'Table', 'Spawn'] as const
export type Piece = typeof catalog[number]
export type Brush = Tool | Piece | 'Select'
export type Item = MapEdge | MapConnection | MapProp | MapSpawn
export type Facing = 0 | 1 | 2 | 3
export const sides: EdgeSide[] = ['positiveY', 'positiveX', 'negativeY', 'negativeX']
export const directions = ['South (+Y)', 'East (+X)', 'North (−Y)', 'West (−X)']
const vectors = [[0, 1], [1, 0], [0, -1], [-1, 0]]
export const spin = (f: Facing): Facing => ([1, 2, 3, 0] as const)[f]
export const isPiece = (value: Brush): value is Piece => catalog.some(t => t === value)
export const coord = ({ x, y, z }: MapCell) => [x, y, z].join(',')
const pair = (a: MapCell, b: MapCell) => [coord(a), coord(b)].sort().join('|')
function offset(at: MapCell, facing: number, length = 1): MapCell {
  const [dx, dy] = vectors[facing]
  return { x: at.x + dx * length, y: at.y + dy * length, z: at.z }
}

export function nearestEdge(x: number, y: number): Facing {
  return Math.abs(x - 0.5) > Math.abs(y - 0.5) ? (x > 0.5 ? 1 : 3) : (y > 0.5 ? 0 : 2)
}

export function facingOf(item: Item): Facing {
  let index: number
  if ('side' in item) index = sides.indexOf(item.side)
  else if ('lower' in item) {
    index = vectors.findIndex(([dx, dy]) =>
      item.upper.x - item.lower.x === 2 * dx && item.upper.y - item.lower.y === 2 * dy)
  } else index = item.facing
  return index === 1 || index === 2 || index === 3 ? index : 0
}
export const anchor = (item: Item) => 'lower' in item ? item.lower : item.at
export function kindOf(item: Item): Piece {
  if ('side' in item) return item.kind === 'door' ? 'Door' : 'Wall'
  if ('lower' in item) return item.kind === 'ramp' ? 'Ramp' : 'Stairs'
  if ('label' in item) return 'Spawn'
  return item.assetId === 'dungeon_crate' ? 'Crate' : 'Table'
}

export function pieceAt(kind: Piece, at: MapCell, facing: Facing, label: string, id: string): Item {
  switch (kind) {
    case 'Wall': return { id, at, side: sides[facing], kind: 'wall', state: 'intact' }
    case 'Door': return { id, at, side: sides[facing], kind: 'door', state: 'closed' }
    case 'Ramp':
    case 'Stairs': return { id, lower: at, upper: { ...offset(at, facing, 2), z: at.z + 1 }, kind: kind === 'Ramp' ? 'ramp' : 'stairs' }
    case 'Spawn': return { id, at, label: label.trim(), facing }
    default: return { id, at, assetId: kind === 'Crate' ? 'dungeon_crate' : 'table_placeholder', facing }
  }
}
export function reposition(item: Item, at: MapCell, facing: Facing): Item {
  if ('side' in item) return { ...item, at, side: sides[facing] }
  if ('lower' in item) return pieceAt(kindOf(item), at, facing, '', item.id)
  return { ...item, at, facing }
}

export function footprint(item: Item): MapCell[] {
  if ('lower' in item) {
    const { lower, upper } = item
    const run = { x: (lower.x + upper.x) / 2, y: (lower.y + upper.y) / 2, z: lower.z }
    return [lower, run, { ...run, z: upper.z }, upper]
  }
  if ('assetId' in item && item.assetId === 'table_placeholder') {
    return [item.at, offset(item.at, item.facing % 2 === 0 ? 1 : 0)]
  }
  return [item.at]
}
const slot = (e: MapEdge) => pair(e.at, offset(e.at, facingOf(e)))
export const edgeAt = (m: MapData, edge: MapEdge) => m.edges.find(e => slot(e) === slot(edge))
export function itemsAt(m: MapData, cell: MapCell, facing: Facing): Item[] {
  const key = coord(cell)
  const edge = pair(cell, offset(cell, facing))
  const walls = m.edges.filter(e => coord(e.at) === key || slot(e) === edge)
  const pieces = [...m.spawns, ...m.props, ...m.connections].filter(i => footprint(i).some(p => coord(p) === key))
  return [...walls.filter(e => slot(e) === edge), ...pieces, ...walls.filter(e => slot(e) !== edge)]
}

type Issue = { message: string; at?: MapCell }
const issue = (message: string, at?: MapCell): Issue => ({ message, at })

// Fast feedback for the editor and portable files. Rust revalidates on every save.
export function geometryIssue(m: MapData): Issue | null {
  if (m.edges.length > 4096 || m.connections.length > 512 || m.props.length > 1024 || m.spawns.length > 128)
    return issue('This placement exceeds the map object limit.')
  const floors = new Set(m.surfaces.map(coord))
  const edges = new Set<string>()
  const slopes = new Set<string>()
  const landings = new Set<string>()
  const occupied = new Set<string>()
  const support = (p: MapCell) => floors.has(coord(p))
  for (const e of m.edges) {
    if (!support(e.at)) return issue('Place an edge on an existing floor.', e.at)
    const key = slot(e)
    if (edges.has(key)) return issue('This boundary already has a wall or door.', e.at)
    edges.add(key)
  }
  for (const link of m.connections) {
    const [a, b, c, d] = footprint(link)
    if (d.z !== a.z + 1 || Math.abs(a.x - d.x) + Math.abs(a.y - d.y) !== 2 || (a.x !== d.x && a.y !== d.y))
      return issue('A slope must go straight across one square and rise one level.', a)
    if (!inside(m, d) || d.z > 8) return issue('Upper landing is outside the board or above level 8.', a)
    if (!support(a)) return issue('Paint the lower landing first.', a)
    if (!support(d)) return issue('Paint the upper landing first.', d)
    for (const [end, run] of [[a, b], [d, c]]) {
      if (support(run)) return issue('Erase the floor in the slope’s middle square first.', run)
      if (slopes.has(coord(run))) return issue('Another slope reserves this square.', run)
      if (edges.has(pair(end, run))) return issue('Remove the edge across the slope entrance.', end)
      slopes.add(coord(run))
      landings.add(coord(end))
    }
  }
  for (const p of m.props) {
    const cells = footprint(p)
    for (const at of cells) {
      if (!inside(m, at)) return issue('The footprint extends outside the board.', p.at)
      if (!support(at)) return issue('Every square under this prop needs a floor.', at)
      if (landings.has(coord(at))) return issue('Keep the slope landing clear of props.', at)
      if (occupied.has(coord(at))) return issue('Another prop occupies this square.', at)
      occupied.add(coord(at))
    }
    if (cells[1] && edges.has(pair(cells[0], cells[1]))) return issue('A table cannot cross a wall or door.', p.at)
  }
  for (const s of m.spawns) {
    if (!s.label.trim() || [...s.label.trim()].length > 60 || /[\p{Cc}\p{Cs}]/u.test(s.label))
      return issue('Give the start a label of 1–60 printable characters.', s.at)
    if (!support(s.at)) return issue('Place a start on an existing floor.', s.at)
    if (occupied.has(coord(s.at))) return issue('A start needs a square clear of props and other starts.', s.at)
    occupied.add(coord(s.at))
  }
  return null
}

export function removeItem(doc: MapTemplate, id: string): MapTemplate {
  const m = doc.mapData
  const keep = (i: Item) => i.id !== id
  return { ...doc, mapData: { ...m, edges: m.edges.filter(keep), connections: m.connections.filter(keep),
    props: m.props.filter(keep), spawns: m.spawns.filter(keep) } }
}

export function place(doc: MapTemplate, item: Item): { next: MapTemplate; error: Issue | null } {
  const m = doc.mapData
  function upsert<T extends Item>(list: T[], target: T) {
    return list.some(i => i.id === target.id) ? list.map(i => i.id === target.id ? target : i) : [...list, target]
  }
  const mapData = { ...m }
  if ('side' in item) mapData.edges = upsert(m.edges, item)
  else if ('lower' in item) mapData.connections = upsert(m.connections, item)
  else if ('label' in item) mapData.spawns = upsert(m.spawns, item)
  else mapData.props = upsert(m.props, item)
  const error = geometryIssue(mapData)
  return { next: error ? doc : { ...doc, mapData }, error }
}
