import { LibraryFailure, localEditor, record, uuid } from '../../services/localEditor'
import type { CombatantView, MapCell, MapTemplate, MoveAccepted, MoveRange, ProfileKind, SavedProfile, SavedTemplate,
  SkirmishView, StartSkirmish, TokenEmblem, WalkIntent, WalkPoint } from '../../../../../shared/protocol'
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
export const spaceOf = ({ position, sizeCells }: CombatantView): Space => ({ at: position, sizeCells })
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

function checkedRoster(v: unknown, { mapData }: MapTemplate): CombatantView[] {
  if (!Array.isArray(v) || !whole(v.length, 1, MAX_COMBATANTS)) throw new Error('Unexpected skirmish roster.')
  const floors = new Set(mapData.surfaces.map(coord))
  const combatants = v.map(c => checkedCombatant(c, floors))
  const taken = combatants.flatMap(c => cellsOf(spaceOf(c))).map(coord)
  if (new Set(combatants.map(c => c.id)).size !== combatants.length || new Set(taken).size !== taken.length)
    throw new Error('Unexpected skirmish roster.')
  return combatants
}

export function checkedSkirmish(v: unknown, expected?: string): SkirmishView {
  if (!record(v) || !id(v.id) || (expected && v.id !== expected) || !whole(v.revision, 1) || !id(v.templateId)
    || !whole(v.sourceRevision, 1)) throw new Error('Unexpected skirmish response.')
  const document = checkedDocument(v.document)
  const combatants = checkedRoster(v.combatants, document)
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

const costIn = (points: readonly WalkPoint[], cell: MapCell) =>
  points.find(p => coord(p.cell) === coord(cell))?.costFeet
/** What it costs to stop on a tile. Undefined when the creature cannot. */
export const stopCost = (range: MoveRange, cell: MapCell) => costIn(range.reachable, cell)
export const canPass = (range: MoveRange, cell: MapCell) => costIn(range.passing, cell) !== undefined

const stale = () => new LibraryFailure(412, 'The skirmish changed. Refresh the current positions.')

function checkedPoints(v: unknown, { mapData }: MapTemplate): WalkPoint[] {
  const floors = new Set(mapData.surfaces.map(coord))
  if (!Array.isArray(v) || v.length > floors.size) throw new Error('Unexpected movement response.')
  return v.map(p => {
    if (!record(p) || !record(p.cell) || !whole(p.costFeet, 0)) throw new Error('Unexpected movement cost.')
    const { x, y, z } = p.cell
    if (!whole(x, 0) || !whole(y, 0) || !whole(z, -4) || !floors.has(coord({ x, y, z })))
      throw new Error('Unexpected movement position.')
    return { cell: { x, y, z }, costFeet: p.costFeet }
  })
}

function moverIn(view: SkirmishView, who: string) {
  const mover = view.combatants.find(c => c.id === who)
  if (!mover) throw new Error('Choose a creature first.')
  return mover
}

/** Stops must be free. A square that can only be passed holds an ally and no enemy. */
export function checkedRange(v: unknown, view: SkirmishView, who: string): MoveRange {
  const mover = moverIn(view, who)
  if (!record(v) || !whole(v.revision, 1)) throw new Error('Unexpected movement response.')
  if (v.revision !== view.revision) throw stale()
  const reachable = checkedPoints(v.reachable, view.document)
  const passing = checkedPoints(v.passing, view.document)
  const seen = new Set([coord(mover.position)])
  for (const { cell, costFeet } of [...reachable, ...passing]) {
    if (seen.has(coord(cell)) || costFeet < 1 || costFeet > mover.remainingFeet) throw new Error('Unexpected reachable tile.')
    seen.add(coord(cell))
  }
  const met = ({ cell }: WalkPoint) => view.combatants.filter(c =>
    c !== mover && overlap(spaceOf(c), { at: cell, sizeCells: mover.sizeCells }))
  if (reachable.some(p => met(p).length) || passing.some(p => !met(p).length || met(p).some(c => c.kind !== mover.kind)))
    throw new Error('Unexpected reachable tile.')
  return { revision: v.revision, reachable, passing }
}

/** Every waypoint must carry the cost Rust listed for it. Only the last one is a stop. */
export function checkedRoute(v: unknown, view: SkirmishView, range: MoveRange, who: string, to: MapCell): WalkPoint[] {
  const path = checkedPoints(v, view.document)
  const [first, ...steps] = path
  const last = steps.at(-1)
  if (!last || first.costFeet !== 0 || coord(first.cell) !== coord(moverIn(view, who).position)
    || coord(last.cell) !== coord(to) || stopCost(range, to) !== last.costFeet) throw new Error('Unexpected route.')
  steps.forEach(({ cell, costFeet }, i) => {
    if (costFeet <= path[i].costFeet || costFeet !== (stopCost(range, cell) ?? costIn(range.passing, cell)))
      throw new Error('Unexpected route.')
  })
  return path
}

/** A move changes one creature. Everyone else must come back exactly as they were. */
export function checkedMove(v: unknown, view: SkirmishView, range: MoveRange, who: string, to: MapCell): MoveAccepted {
  if (!record(v) || v.revision !== view.revision + 1) throw new Error('Unexpected move response.')
  const path = checkedRoute(v.path, view, range, who, to)
  const combatants = checkedRoster(v.combatants, view.document)
  const spent = path[path.length - 1].costFeet
  const expected = view.combatants.map(c => c.id === who ? { ...c, position: to, remainingFeet: c.remainingFeet - spent } : c)
  const print = (c: CombatantView) => [c.id, c.name, c.kind, c.emblem, c.sizeCells, coord(c.position), c.speedFeet, c.remainingFeet].join()
  if (combatants.length !== expected.length || combatants.some((c, i) => print(c) !== print(expected[i])))
    throw new Error('Unexpected move response.')
  return { revision: view.revision + 1, path, combatants }
}

export async function localSkirmishes() {
  const [send, maps, profiles] = await Promise.all([localEditor(), localLibrary(), profileLibrary()])
  if (!send || !maps || !profiles) return null
  const creature = (view: SkirmishView, who: string) => '/api/v1/skirmishes/' + view.id + '/combatants/' + who
  return {
    maps, profiles,
    range: async (view: SkirmishView, who: string) => checkedRange(await send(creature(view, who) + '/range'), view, who),
    async preview(view: SkirmishView, range: MoveRange, who: string, destination: MapCell) {
      const body: WalkIntent = { destination }
      const v = await send(creature(view, who) + '/preview', 'POST', body, view.revision)
      if (!record(v) || v.revision !== view.revision) throw stale()
      return checkedRoute(v.path, view, range, who, destination)
    },
    async move(view: SkirmishView, range: MoveRange, who: string, destination: MapCell) {
      const body: WalkIntent = { destination }
      return checkedMove(await send(creature(view, who) + '/move', 'POST', body, view.revision), view, range, who, destination)
    },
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
