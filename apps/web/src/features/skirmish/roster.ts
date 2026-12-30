import { localEditor, record, uuid } from '../../services/localEditor'
import type { CombatantView, MapCell, MapTemplate, ProfileKind, SavedProfile, SavedTemplate, SkirmishView,
  StartSkirmish, TokenEmblem } from '../../../../../shared/protocol'
import { coord, footprint } from '../maps/geometry'
import { localLibrary } from '../maps/library'
import { checkedDocument } from '../maps/portable'
import { profileLibrary } from '../profiles/library'
import { emblems, kinds } from '../profiles/profile'

export type SkirmishApi = NonNullable<Awaited<ReturnType<typeof localSkirmishes>>>
export const MAX_COMBATANTS = 32

/** A creature takes a square of cells. `at` is the one with the smallest x and y. */
export type Space = { at: MapCell; sizeCells: number }
export type Placed = Space & {
  key: string
  profileId: string
  profileRevision: number
  name: string
  kind: ProfileKind
  emblem: TokenEmblem
  speedFeet: number
}

export function cellsOf({ at, sizeCells }: Space): MapCell[] {
  return Array.from({ length: sizeCells * sizeCells }, (_, i) =>
    ({ x: at.x + i % sizeCells, y: at.y + Math.floor(i / sizeCells), z: at.z }))
}
export const covers = (space: Space, cell: MapCell) => cellsOf(space).some(c => coord(c) === coord(cell))
export const overlap = (a: Space, b: Space) => cellsOf(a).some(cell => covers(b, cell))
export const side = (kind: ProfileKind) => kind === 'player' ? 'Player' : 'Enemy'

/** Repeated names get a number, in roster order. */
export function labels(roster: readonly { name: string }[]) {
  const seen = new Map<string, number>()
  return roster.map(({ name }) => {
    if (roster.filter(r => r.name === name).length === 1) return name
    const n = (seen.get(name) ?? 0) + 1
    seen.set(name, n)
    return name + ' ' + n
  })
}

/** Quick feedback while placing. Rust decides when the skirmish starts, including walls inside a wide space. */
export function openFloor({ mapData }: MapTemplate) {
  const open = new Set(mapData.surfaces.map(coord))
  for (const cell of mapData.props.flatMap(footprint)) open.delete(coord(cell))
  return (space: Space) => cellsOf(space).every(cell => open.has(coord(cell)))
}

export function placeProfile({ id, revision, document }: SavedProfile, at: MapCell, key: string): Placed {
  const { name, kind, emblem, sizeCells, speeds } = document
  return { key, at, profileId: id, profileRevision: revision, name, kind, emblem, sizeCells, speedFeet: speeds.walk }
}

const whole = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max
const id = (v: unknown): v is string => typeof v === 'string' && uuid.test(v)

function checkedCombatant(v: unknown, floors: Set<string>): CombatantView {
  const kind = record(v) && kinds.find(k => k === v.kind)
  const emblem = record(v) && emblems.find(e => e === v.emblem)
  if (!record(v) || !kind || !emblem || !id(v.id) || typeof v.name !== 'string' || !v.name.trim() || [...v.name].length > 80
    || !whole(v.sizeCells, 1, 4) || !whole(v.speedFeet, 0, 1000) || !whole(v.remainingFeet, 0, v.speedFeet)
    || !record(v.position)) throw new Error('Unexpected creature.')
  const { x, y, z } = v.position
  if (!whole(x, 0, 39) || !whole(y, 0, 39) || !whole(z, -4, 8)) throw new Error('Unexpected creature position.')
  const position = { x, y, z }
  if (!cellsOf({ at: position, sizeCells: v.sizeCells }).every(c => floors.has(coord(c))))
    throw new Error('Unexpected creature position.')
  return { id: v.id, name: v.name, kind, emblem, sizeCells: v.sizeCells, position,
    speedFeet: v.speedFeet, remainingFeet: v.remainingFeet }
}

export function checkedSkirmish(v: unknown, expected?: string): SkirmishView {
  if (!record(v) || !id(v.id) || (expected && v.id !== expected) || !whole(v.revision, 1) || !id(v.templateId)
    || !whole(v.sourceRevision, 1) || !Array.isArray(v.combatants) || !whole(v.combatants.length, 1, MAX_COMBATANTS))
    throw new Error('Unexpected skirmish response.')
  const document = checkedDocument(v.document)
  const floors = new Set(document.mapData.surfaces.map(coord))
  const combatants = v.combatants.map(c => checkedCombatant(c, floors))
  const taken = combatants.flatMap(c => cellsOf({ at: c.position, sizeCells: c.sizeCells })).map(coord)
  if (new Set(combatants.map(c => c.id)).size !== combatants.length || new Set(taken).size !== taken.length)
    throw new Error('Unexpected skirmish roster.')
  return { id: v.id, revision: v.revision, templateId: v.templateId, sourceRevision: v.sourceRevision, document, combatants }
}

/** A new skirmish must hold exactly the creatures that were placed. */
export function checkedStart(v: unknown, map: SavedTemplate, placed: readonly Placed[]): SkirmishView {
  const view = checkedSkirmish(v)
  if (view.revision !== 1 || view.templateId !== map.id || view.sourceRevision !== map.revision
    || view.combatants.length !== placed.length || view.combatants.some((c, i) => c.kind !== placed[i].kind
      || c.sizeCells !== placed[i].sizeCells || coord(c.position) !== coord(placed[i].at) || c.remainingFeet !== c.speedFeet))
    throw new Error('Unexpected skirmish response.')
  return view
}

export async function localSkirmishes() {
  const [send, maps, profiles] = await Promise.all([localEditor(), localLibrary(), profileLibrary()])
  if (!send || !maps || !profiles) return null
  return {
    maps, profiles,
    read: async (key: string) => checkedSkirmish(await send('/api/v1/skirmishes/' + key), key),
    async start(map: SavedTemplate, placed: readonly Placed[]) {
      const body: StartSkirmish = { expectedRevision: map.revision,
        combatants: placed.map(({ profileId, profileRevision, at }) => ({ profileId, profileRevision, at })) }
      return checkedStart(await send('/api/v1/map-templates/' + map.id + '/skirmishes', 'POST', body), map, placed)
    },
  }
}

/** The roster index in a rejected start, such as `combatants[2].at`. */
export function rejectedIndex(path: string | undefined) {
  const found = /^combatants\[(\d+)\]\.at$/.exec(path ?? '')
  return found ? Number(found[1]) : null
}
