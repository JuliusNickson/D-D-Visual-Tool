import type { MapCell, MapData, MapTemplate, Surface } from '../../../../../shared/protocol'

export type Point = Pick<MapCell, 'x' | 'y'>
export type Tool = 'Paint' | 'Erase' | 'Fill' | 'Pan'
export type History = { past: MapTemplate[]; current: MapTemplate; future: MapTemplate[] }

export function history(current: MapTemplate): History {
  return { past: [], current, future: [] }
}

export function edit(h: History, next: MapTemplate): History {
  if (next === h.current) return h
  return { past: [...h.past.slice(-99), h.current], current: next, future: [] }
}

export function undo(h: History): History {
  const current = h.past.at(-1)
  return current ? { past: h.past.slice(0, -1), current, future: [h.current, ...h.future] } : h
}

export function redo(h: History): History {
  const [current, ...future] = h.future
  return current ? { past: [...h.past, h.current], current, future } : h
}

export function floorName(z: number, tavern: boolean) {
  if (z === 0) return 'Ground'
  if (tavern && (z === 1 || z === 2)) return z === 1 ? 'Landing' : 'Balcony'
  return 'Level ' + z
}

/** A tile in words, such as `Balcony (8, 3) at 10 ft`. */
export const tileName = ({ x, y, z }: MapCell, tavern: boolean) =>
  floorName(z, tavern) + ' (' + x + ', ' + y + ')' + (z ? ' at ' + z * 5 + ' ft' : '')

export function inside(m: MapData, p: Point) {
  return Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.x < m.width && p.y >= 0 && p.y < m.height
}

export function line(a: Point, b: Point): Point[] {
  const dx = b.x - a.x, dy = b.y - a.y
  const n = Math.max(Math.abs(dx), Math.abs(dy))
  if (!n) return [a]
  return Array.from({ length: n + 1 }, (_, i) => ({
    x: Math.round(a.x + dx * i / n), y: Math.round(a.y + dy * i / n),
  }))
}

const key = (p: Point) => p.x + ',' + p.y
const offsets = { positiveX: [1, 0], negativeX: [-1, 0], positiveY: [0, 1], negativeY: [0, -1] }
const boundary = (a: Point, b: Point) => [key(a), key(b)].sort().join('|')

export function ground(m: MapData, level = 0) {
  const floors = new Set(m.surfaces.filter(s => s.z === level).map(key))
  const reserved = new Set(m.connections.filter(c => c.lower.z === level || c.upper.z === level)
    .map(({ lower, upper }) => key({ x: (lower.x + upper.x) / 2, y: (lower.y + upper.y) / 2 })))
  return { floors, reserved }
}

export function region(m: MapData, start: Point, level = 0) {
  const { floors, reserved } = ground(m, level)
  if (!inside(m, start) || reserved.has(key(start))) return []
  const barriers = new Set<string>()
  for (const { at, side, state } of m.edges) {
    if (at.z !== level || (state !== 'intact' && state !== 'closed')) continue
    const [dx, dy] = offsets[side]
    barriers.add(boundary(at, { x: at.x + dx, y: at.y + dy }))
  }
  const occupied = floors.has(key(start))
  const seen = new Set([key(start)])
  const queue = [start]
  for (const p of queue) {
    for (const [dx, dy] of Object.values(offsets)) {
      const next = { x: p.x + dx, y: p.y + dy }
      const k = key(next)
      if (!inside(m, next) || seen.has(k) || reserved.has(k) || barriers.has(boundary(p, next))
        || floors.has(k) !== occupied) continue
      queue.push(next)
      seen.add(k)
    }
  }
  return queue
}

export type Change = {
  cells: Point[]
  erase: boolean
  removed: string[]
  next: MapTemplate
}

export function plan(doc: MapTemplate, points: Point[], tool: Tool, level = 0): Change | string {
  if (!Number.isInteger(level) || level < -4 || level > 8) return 'Choose a level from −4 to 8.'
  const m = doc.mapData
  const { floors, reserved } = ground(m, level)
  const first = points[0]
  if (!first || tool === 'Pan') return 'Select a cell on the board.'
  const erase = tool === 'Erase' || (tool === 'Fill' && floors.has(key(first)))
  const targets = tool === 'Fill' ? region(m, first, level) : points
  if (points.some(p => !inside(m, p))) return 'Outside the board.'
  if (points.some(p => reserved.has(key(p)))) return 'Stairs or a ramp reserve this cell.'
  const selected = new Set<string>()
  const cells = targets.filter(p => {
    const k = key(p)
    if (selected.has(k) || floors.has(k) !== erase) return false
    selected.add(k)
    return true
  })
  if (!cells.length) return erase ? 'Already empty.' : 'Already stone.'
  if (!erase) {
    if (m.surfaces.length + cells.length > 8192) return 'This edit would exceed 8,192 surfaces.'
    const added: Surface[] = cells.map(({ x, y }) => ({ x, y, z: level, assetId: 'dungeon_floor_stone' }))
    return { cells, erase, removed: [], next: { ...doc, mapData: { ...m, surfaces: [...m.surfaces, ...added] } } }
  }
  const hit = (p: MapCell) => p.z === level && selected.has(key(p))
  const removed: string[] = []
  function keep(label: string, ...support: MapCell[]) {
    const at = support.find(hit)
    if (!at) return true
    removed.push(label + ' (' + key(at) + ')')
    return false
  }
  const mapData = {
    ...m, surfaces: m.surfaces.filter(s => !hit(s)),
    edges: m.edges.filter(e => keep(e.kind + ' ' + e.side, e.at)),
    connections: m.connections.filter(c => keep(c.kind, c.lower, c.upper)),
    spawns: m.spawns.filter(s => keep('spawn ' + s.label, s.at)),
    props: m.props.filter(({ at, assetId, facing }) => {
      if (assetId === 'dungeon_crate') return keep('crate', at)
      return keep('table', at, { ...at, x: at.x + 1 - facing % 2, y: at.y + facing % 2 })
    }),
  }
  return { cells, erase, removed, next: { ...doc, mapData } }
}
