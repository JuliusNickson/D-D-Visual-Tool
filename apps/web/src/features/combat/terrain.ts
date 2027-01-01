import type { CombatTerrain, CombatView, MapCell, MapTemplate, ObjectHp } from '../../../../../shared/protocol'
import { record } from '../../services/localEditor'
import { coord } from '../maps/geometry'
import { portable } from '../maps/drafts'
import { sideNames } from './doors'

const MAX_CHANGED = 128
export const MAX_COLLAPSED = 256
const bad = () => new Error('Invalid combat terrain.')

/** Check what the fight destroyed against the map that is left. `checkedRoster` checks who lost a floor. */
export function checkedTerrain(v: unknown, document: MapTemplate): CombatTerrain {
  if (!record(v) || !Array.isArray(v.objectHp) || v.objectHp.length > MAX_CHANGED
    || !Array.isArray(v.brokenEdges) || !Array.isArray(v.brokenProps)
    || !Array.isArray(v.collapsed) || v.collapsed.length > MAX_COLLAPSED || !Array.isArray(v.unsupported)) throw bad()
  const { mapData } = document
  // Put everything lost back. This checks shapes and bounds, and that nothing is both lost and standing.
  const authored: unknown = { ...document, mapData: { ...mapData,
    surfaces: [...mapData.surfaces, ...v.collapsed.map((c: unknown) => record(c) ? { ...c, assetId: 'dungeon_floor_stone' } : c)],
    edges: [...mapData.edges, ...v.brokenEdges], props: [...mapData.props, ...v.brokenProps] } }
  if (!portable(authored)) throw bad()
  const whole = authored.mapData
  const standing = new Set([...mapData.edges.filter(e => e.state !== 'broken'), ...mapData.props].map(i => i.id))
  const available = new Set(standing)
  const floor = new Set(mapData.surfaces.map(coord))
  const links = v.breakTriggers === undefined ? [] : v.breakTriggers
  if (!Array.isArray(links) || links.length > 8) throw bad()
  const breakTriggers = links.map((link: unknown) => {
    if (!record(link) || typeof link.objectId !== 'string' || !available.delete(link.objectId)
      || !Array.isArray(link.cells) || !link.cells.length || link.cells.length > 64) throw bad()
    const cells = link.cells.map((c: unknown): MapCell => {
      if (!record(c) || ![c.x, c.y, c.z].every(Number.isSafeInteger)) throw bad()
      const at = { x: Number(c.x), y: Number(c.y), z: Number(c.z) }
      if (!floor.delete(coord(at))) throw bad()
      return at
    })
    return { objectId: link.objectId, cells }
  })
  if (!floor.size || mapData.surfaces.length - floor.size > Math.min(64, MAX_COLLAPSED - v.collapsed.length)) throw bad()
  const objectHp = v.objectHp.map((o: unknown): ObjectHp => {
    if (!record(o) || typeof o.objectId !== 'string' || !standing.delete(o.objectId)
      || typeof o.currentHp !== 'number' || typeof o.maximumHp !== 'number'
      || !Number.isInteger(o.currentHp) || !Number.isInteger(o.maximumHp)
      || o.currentHp < 1 || o.currentHp > o.maximumHp || o.maximumHp > 99999) throw bad()
    return { objectId: o.objectId, currentHp: o.currentHp, maximumHp: o.maximumHp }
  })
  const unsupported = v.unsupported.map((id: unknown) => {
    if (typeof id !== 'string') throw bad()
    return id
  })
  return {
    objectHp, unsupported, ...(breakTriggers.length ? { breakTriggers } : {}),
    brokenEdges: whole.edges.slice(mapData.edges.length),
    brokenProps: whole.props.slice(mapData.props.length),
    collapsed: whole.surfaces.slice(mapData.surfaces.length).map(({ x, y, z }) => ({ x, y, z })),
  }
}

type Fight = Pick<CombatView, 'document' | 'terrain'>

/** Every wall, door and prop, including those that broke or fell. The log can still name them. */
export const mapObjects = ({ document: { mapData }, terrain }: Fight) => ({
  edges: [...mapData.edges, ...terrain.brokenEdges], props: [...mapData.props, ...terrain.brokenProps],
})

export function objectNames(fight: Fight, place: (at: MapCell) => string) {
  const { edges, props } = mapObjects(fight)
  return new Map([
    ...edges.map(e => [e.id, 'the ' + e.kind + ' at ' + place(e.at) + ', ' + sideNames[e.side] + ' side'] as const),
    ...props.map(p => [p.id, 'the ' + (p.assetId === 'dungeon_crate' ? 'crate' : 'table') + ' at ' + place(p.at)] as const),
  ])
}

export const untouched: CombatTerrain = { objectHp: [], brokenEdges: [], brokenProps: [], collapsed: [], unsupported: [] }
