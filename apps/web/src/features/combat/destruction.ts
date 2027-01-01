import type { CombatView, MapCell, MapEdge, MapProp } from '../../../../../shared/protocol'
import { coord, footprint } from '../maps/geometry'
import { cellsOf, openFloor, spaceOf } from '../skirmish/roster'
import { edgeCells } from './doors'
import { MAX_COLLAPSED } from './terrain'

export type Fixture = MapEdge | MapProp
export type Preview = { support?: string; revision: number; cells: MapCell[]; problem?: string }

export const presets: [string, number][] = [
  ['Door', 20], ['Wall', 50], ['Bridge support', 30],
  ['Fragile · Tiny (1d4)', 2], ['Fragile · Small (1d6)', 3],
  ['Fragile · Medium (1d8)', 4], ['Fragile · Large (1d10)', 5],
  ['Resilient · Tiny (2d4)', 5], ['Resilient · Small (3d6)', 10],
  ['Resilient · Medium (4d8)', 18], ['Resilient · Large (5d10)', 27],
]

export function damageAdvice(type: string, save: string) {
  if (type === 'poison' || type === 'psychic') return 'Objects are immune to poison and psychic damage.'
  if (save && save !== 'strength' && save !== 'dexterity') return 'Objects ignore effects requiring this save.'
  return ''
}

export function standing(view: CombatView): Fixture[] {
  const { edges, props } = view.document.mapData
  return [...edges.filter(e => e.kind === 'door'), ...props, ...edges.filter(e => e.kind === 'wall' && e.state === 'intact')]
}

export function toggleSquare(view: CombatView, cells: MapCell[], at: MapCell): Preview {
  const { revision, document: { mapData }, terrain } = view
  const key = coord(at)
  if (cells.some(c => coord(c) === key)) return { revision, cells: cells.filter(c => coord(c) !== key) }
  const reject = (problem: string) => ({ revision, cells, problem })
  if (!mapData.surfaces.some(c => coord(c) === key)) return reject('Choose an existing floor square.')
  if (mapData.connections.some(c => coord(c.lower) === key || coord(c.upper) === key))
    return reject('Stair and ramp landings must stay in place.')
  if (cells.length + terrain.collapsed.length >= MAX_COLLAPSED) return reject('A fight can lose at most 256 squares.')
  if (cells.length + 1 >= mapData.surfaces.length) return reject('Keep at least one floor square.')
  // Surface objects also carry an asset ID. Only send the three coordinates.
  return { revision, cells: [...cells, { x: at.x, y: at.y, z: at.z }] }
}

/** Explain the proposed loss. Only a confirmed server view removes surfaces or flags a fall. */
export function consequences(view: CombatView, cells: MapCell[]) {
  const { mapData } = view.document
  const chosen = new Set(cells.map(coord))
  const left = new Set(mapData.surfaces.map(coord).filter(key => !chosen.has(key)))
  const lost = (at: MapCell) => chosen.has(coord(at))
  const creatures = view.combatants.filter(c => !view.terrain.unsupported.includes(c.id) && cellsOf(spaceOf(c)).some(lost))
  const objects = [
    ...mapData.props.filter(p => footprint(p).some(lost)),
    ...mapData.edges.filter(e => edgeCells(e).every(c => !left.has(coord(c)))),
  ]
  return { creatures, objects }
}

/** Filter choices for a complete footprint. The server rechecks the landing with the locked revision. */
export function landingOptions(view: CombatView, id: string) {
  const mover = view.combatants.find(c => c.id === id)
  if (!mover || !view.terrain.unsupported.includes(id)) return []
  const clear = openFloor(view.document)
  const occupied = new Set(view.combatants.filter(c => c.id !== id).flatMap(c => cellsOf(spaceOf(c))).map(coord))
  const barriers = new Map<string, string[]>()
  for (const e of view.document.mapData.edges) {
    if (e.state !== 'closed' && e.state !== 'intact') continue
    const [a, b] = edgeCells(e).map(coord)
    barriers.set(a, [...(barriers.get(a) ?? []), b])
  }
  return view.document.mapData.surfaces.filter(at => {
    const space = { at, sizeCells: mover.sizeCells }
    if (!clear(space)) return false
    const keys = new Set(cellsOf(space).map(coord))
    for (const k of keys) {
      if (occupied.has(k) || barriers.get(k)?.some(neighbor => keys.has(neighbor))) return false
    }
    return true
  })
}
