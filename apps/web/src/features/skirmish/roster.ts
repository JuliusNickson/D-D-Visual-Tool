import { LibraryFailure, localEditor, record, uuid } from '../../services/localEditor'
import type { DisplacementResult, DisplacementAccepted, ForceIntent, TeleportIntent, CombatantView, LoggedChange, MapCell, MapTemplate, MoveAccepted, MoveRange, OverrideAccepted, OverrideChange,
  OverrideEntry, OverrideIntent, ProfileKind, SavedProfile, SavedTemplate,
  SkirmishView, StartSkirmish, TokenEmblem, WalkIntent, WalkPoint } from '../../../../../shared/protocol'
import { coord, footprint } from '../maps/geometry'
import { localLibrary } from '../maps/library'
import { checkedDocument } from '../maps/portable'
import { profileLibrary } from '../profiles/library'
import { emblems, kinds } from '../profiles/profile'

export type SkirmishApi = NonNullable<Awaited<ReturnType<typeof localSkirmishes>>>
export const MAX_COMBATANTS = 32
/** The most movement an override may give. */
export const MAX_FEET = 1000
export const MAX_REASON = 200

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
  flightSpeedFeet: number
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
  return { key, at, profileId: id, profileRevision: revision, name, kind, emblem, sizeCells, speedFeet: speeds.walk, flightSpeedFeet: speeds.fly }
}

const whole = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max
const id = (v: unknown): v is string => typeof v === 'string' && uuid.test(v)

function checkedCombatant(v: unknown, floors: Set<string>, unsupported: readonly string[]): CombatantView {
  const kind = record(v) && kinds.find(k => k === v.kind)
  const emblem = record(v) && emblems.find(e => e === v.emblem)
  if (!record(v) || !kind || !emblem || !id(v.id) || typeof v.name !== 'string' || !v.name.trim() || [...v.name].length > 80
    || !whole(v.sizeCells, 1, 4) || !whole(v.speedFeet, 0, MAX_FEET) || !whole(v.remainingFeet, 0, MAX_FEET)
    || !whole(v.flightSpeedFeet, 0, MAX_FEET) || !whole(v.remainingFlightFeet, 0, v.flightSpeedFeet)
    || !record(v.position)) throw new Error('Unexpected creature.')
  const { x, y, z } = v.position
  if (!whole(x, 0, 39) || !whole(y, 0, 39) || !whole(z, -4, 8)) throw new Error('Unexpected creature position.')
  const position = { x, y, z }
  const standing = cellsOf({ at: position, sizeCells: v.sizeCells }).every(c => floors.has(coord(c)))
  if (standing === unsupported.includes(v.id))
    throw new Error('Unexpected creature position.')
  return { id: v.id, name: v.name, kind, emblem, sizeCells: v.sizeCells, position,
    speedFeet: v.speedFeet, remainingFeet: v.remainingFeet,
    flightSpeedFeet: v.flightSpeedFeet, remainingFlightFeet: v.remainingFlightFeet }
}

/** Only a saved fight can have creatures without a floor, and it must name every one of them. */
export function checkedRoster(v: unknown, { mapData }: MapTemplate, unsupported: readonly string[] = []): CombatantView[] {
  if (!Array.isArray(v) || !whole(v.length, 1, MAX_COMBATANTS)) throw new Error('Unexpected skirmish roster.')
  const floors = new Set(mapData.surfaces.map(coord))
  const combatants = v.map(c => checkedCombatant(c, floors, unsupported))
  const taken = combatants.flatMap(c => cellsOf(spaceOf(c))).map(coord)
  if (new Set(unsupported).size !== unsupported.length || unsupported.some(id => !combatants.some(c => c.id === id)))
    throw new Error('Unexpected skirmish roster.')
  if (new Set(combatants.map(c => c.id)).size !== combatants.length || new Set(taken).size !== taken.length)
    throw new Error('Unexpected skirmish roster.')
  return combatants
}

function checkedFloor(v: unknown, floors: Set<string>): MapCell {
  if (!record(v) || !whole(v.x, 0) || !whole(v.y, 0) || !whole(v.z, -4)) throw new Error('Unexpected override.')
  const cell = { x: v.x, y: v.y, z: v.z }
  if (!floors.has(coord(cell))) throw new Error('Unexpected override.')
  return cell
}

function checkedEntry(v: unknown, combatants: readonly CombatantView[], { mapData }: MapTemplate): OverrideEntry {
  if (!record(v) || !record(v.change) || !whole(v.revision, 2) || typeof v.reason !== 'string' || !v.reason.trim()
    || [...v.reason].length > MAX_REASON) throw new Error('Unexpected override.')
  const combatantId = combatants.find(c => c.id === v.combatantId)?.id
  const { kind, from, to, fromFeet, toFeet } = v.change
  let change: LoggedChange
  if (kind === 'place') {
    const floors = new Set(mapData.surfaces.map(coord))
    change = { kind, from: checkedFloor(from, floors), to: checkedFloor(to, floors) }
  } else if (kind === 'movement' && whole(fromFeet, 0, MAX_FEET) && whole(toFeet, 0, MAX_FEET)) change = { kind, fromFeet, toFeet }
  else throw new Error('Unexpected override.')
  if (!combatantId) throw new Error('Unexpected override.')
  return { revision: v.revision, combatantId, change, reason: v.reason }
}

export function checkedSkirmish(v: unknown, expected?: string): SkirmishView {
  if (!record(v) || !id(v.id) || (expected && v.id !== expected) || !whole(v.revision, 1) || !id(v.templateId)
    || !whole(v.sourceRevision, 1)) throw new Error('Unexpected skirmish response.')
  const document = checkedDocument(v.document)
  const combatants = checkedRoster(v.combatants, document)
  if (!Array.isArray(v.overrides)) throw new Error('Unexpected override.')
  const overrides = v.overrides.map(entry => checkedEntry(entry, combatants, document))
  // Oldest first, and none from a revision that has not happened.
  if (overrides.some((entry, i) => entry.revision <= (overrides[i - 1]?.revision ?? 1)) || (overrides.at(-1)?.revision ?? 1) > v.revision)
    throw new Error('Unexpected override.')
  return { id: v.id, revision: v.revision, templateId: v.templateId, sourceRevision: v.sourceRevision, document, combatants, overrides }
}

/** A new skirmish must hold exactly the creatures that were placed. */
export function checkedStart(v: unknown, map: SavedTemplate, placed: readonly Placed[]): SkirmishView {
  const view = checkedSkirmish(v)
  if (view.revision !== 1 || view.overrides.length || view.templateId !== map.id || view.sourceRevision !== map.revision
    || view.combatants.length !== placed.length || view.combatants.some((c, i) => c.kind !== placed[i].kind
      || c.sizeCells !== placed[i].sizeCells || coord(c.position) !== coord(placed[i].at) || c.remainingFeet !== c.speedFeet
      || c.flightSpeedFeet !== placed[i].flightSpeedFeet || c.remainingFlightFeet !== c.flightSpeedFeet))
    throw new Error('Unexpected skirmish response.')
  return view
}

const costIn = (points: readonly WalkPoint[], cell: MapCell) =>
  points.find(p => coord(p.cell) === coord(cell))?.costFeet
/** What it costs to stop on a tile. Undefined when the creature cannot. */
export const stopCost = (range: MoveRange, cell: MapCell) => costIn(range.reachable, cell)
export const canPass = (range: MoveRange, cell: MapCell) => costIn(range.passing, cell) !== undefined

const stale = () => new LibraryFailure(412, 'The skirmish changed. Refresh the current positions.')

export const directions = [
  ['Northwest', -1, -1], ['North', 0, -1], ['Northeast', 1, -1],
  ['West', -1, 0], ['East', 1, 0],
  ['Southwest', -1, 1], ['South', 0, 1], ['Southeast', 1, 1],
] as const

export type Travel = 'walk' | 'flight'
export type Effect = { kind: 'force'; body: ForceIntent } | { kind: 'teleport'; body: TeleportIntent }

function checkedPoints(v: unknown, { mapData }: MapTemplate, airSize = 0): WalkPoint[] {
  const floors = new Set(mapData.surfaces.map(coord))
  if (!Array.isArray(v) || v.length > (airSize ? mapData.width * mapData.height * 13 : floors.size)) throw new Error('Unexpected movement response.')
  return v.map(p => {
    if (!record(p) || !record(p.cell) || !whole(p.costFeet, 0)) throw new Error('Unexpected movement cost.')
    const { x, y, z } = p.cell
    if (!whole(x, 0) || !whole(y, 0) || !whole(z, -4, 8) ||
      (airSize ? x + airSize > mapData.width || y + airSize > mapData.height : !floors.has(coord({ x, y, z }))))
      throw new Error('Unexpected movement position.')
    return { cell: { x, y, z }, costFeet: p.costFeet }
  })
}

function moverIn(view: SkirmishView, who: string) {
  const mover = view.combatants.find(c => c.id === who)
  if (!mover) throw new Error('Choose a creature first.')
  return mover
}

/** Stops must be free. Flight can also pass through air without floor support. */
export function checkedRange(v: unknown, view: SkirmishView, who: string, mode: Travel = 'walk'): MoveRange {
  const mover = moverIn(view, who)
  if (!record(v) || !whole(v.revision, 1)) throw new Error('Unexpected movement response.')
  if (v.revision !== view.revision) throw stale()
  const reachable = checkedPoints(v.reachable, view.document)
  const flying = mode === 'flight'
  const allowance = flying ? mover.remainingFlightFeet : mover.remainingFeet
  const passing = checkedPoints(v.passing, view.document, flying ? mover.sizeCells : 0)
  const supported = openFloor(view.document)
  const seen = new Set([coord(mover.position)])
  for (const { cell, costFeet } of [...reachable, ...passing]) {
    if (seen.has(coord(cell)) || costFeet < 1 || costFeet > allowance || costFeet % 5) throw new Error('Unexpected reachable tile.')
    seen.add(coord(cell))
  }
  const occupied = new Map(view.combatants.filter(c => c !== mover).flatMap(c =>
    cellsOf(spaceOf(c)).map(cell => [coord(cell), c.kind] as const)))
  const legal = ({ cell }: WalkPoint, stop: boolean) => {
    const space = { at: cell, sizeCells: mover.sizeCells }
    const occupants = cellsOf(space).map(p => occupied.get(coord(p)))
    if (stop) return supported(space) && !occupants.some(Boolean)
    return !occupants.some(k => k && k !== mover.kind) &&
      (occupants.some(Boolean) || (flying && !supported(space)))
  }
  if (reachable.some(p => !legal(p, true)) || passing.some(p => !legal(p, false)))
    throw new Error('Unexpected reachable tile.')
  return { revision: v.revision, reachable, passing }
}

/** Every waypoint must carry the cost Rust listed for it. Only the last one is a stop. */
export function checkedRoute(v: unknown, view: SkirmishView, range: MoveRange, who: string, to: MapCell, mode: Travel = 'walk'): WalkPoint[] {
  const path = checkedPoints(v, view.document, mode === 'flight' ? moverIn(view, who).sizeCells : 0)
  const [first, ...steps] = path
  const last = steps.at(-1)
  if (!last || first.costFeet !== 0 || coord(first.cell) !== coord(moverIn(view, who).position)
    || coord(last.cell) !== coord(to) || stopCost(range, to) !== last.costFeet) throw new Error('Unexpected route.')
  if (range.revision !== view.revision) throw stale()
  steps.forEach(({ cell, costFeet }, i) => {
    const prev = path[i].cell
    if (mode === 'flight' && (costFeet !== path[i].costFeet + 5 ||
      Math.max(Math.abs(cell.x - prev.x), Math.abs(cell.y - prev.y)) + Math.abs(cell.z - prev.z) !== 1))
      throw new Error('Unexpected flight step.')
    if (costFeet <= path[i].costFeet || costFeet !== (stopCost(range, cell) ?? costIn(range.passing, cell)))
      throw new Error('Unexpected route.')
  })
  return path
}

/** Everyone must come back exactly as they were, apart from the expected change to one creature. */
function checkedChange(v: unknown, view: SkirmishView, who: string, change: Partial<CombatantView>) {
  const combatants = checkedRoster(v, view.document)
  const expected = view.combatants.map(c => c.id === who ? { ...c, ...change } : c)
  const print = (c: CombatantView) => [c.id, c.name, c.kind, c.emblem, c.sizeCells, coord(c.position), c.speedFeet, c.remainingFeet,
    c.flightSpeedFeet, c.remainingFlightFeet].join()
  if (combatants.length !== expected.length || combatants.some((c, i) => print(c) !== print(expected[i])))
    throw new Error('Unexpected move response.')
  return combatants
}

export function checkedMove(v: unknown, view: SkirmishView, range: MoveRange, who: string, to: MapCell, mode: Travel = 'walk'): MoveAccepted {
  if (!record(v) || v.revision !== view.revision + 1) throw new Error('Unexpected move response.')
  const path = checkedRoute(v.path, view, range, who, to, mode)
  const balance = mode === 'flight' ? 'remainingFlightFeet' : 'remainingFeet'
  const remaining = moverIn(view, who)[balance] - path[path.length - 1].costFeet
  return { revision: view.revision + 1, path,
    combatants: checkedChange(v.combatants, view, who, { position: to, [balance]: remaining }) }
}

export function checkedEffect(v: unknown, view: SkirmishView, who: string, intent: Effect): DisplacementResult {
  const fail = () => new Error('Unexpected displacement.')
  if (!record(v) || !Array.isArray(v.path) || !whole(v.distanceFeet, 5, MAX_FEET) ||
    v.path.length < 2 || v.path.length > 201 || typeof v.stoppedEarly !== 'boolean') throw fail()
  const mover = moverIn(view, who)
  const floors = new Set(view.document.mapData.surfaces.map(coord))
  const supported = openFloor(view.document)
  const path = v.path.map(p => checkedFloor(p, floors))
  const first = mover.position
  if (coord(path[0]) !== coord(first)) throw fail()
  for (const at of path.slice(1)) {
    const space = { at, sizeCells: mover.sizeCells }
    if (!supported(space) || view.combatants.some(c => c !== mover && overlap(space, spaceOf(c)))) throw fail()
  }
  if (intent.kind === 'teleport') {
    const { destination: to, rangeFeet } = intent.body
    if (path.length !== 2 || coord(path[1]) !== coord(to) || v.stoppedEarly || v.distanceFeet > rangeFeet ||
      v.distanceFeet !== 5 * Math.max(Math.abs(to.x - first.x), Math.abs(to.y - first.y), Math.abs(to.z - first.z))) throw fail()
  } else {
    const { dx, dy, distanceFeet } = intent.body
    if (v.distanceFeet !== (path.length - 1) * 5 || v.distanceFeet > distanceFeet ||
      v.stoppedEarly !== (v.distanceFeet < distanceFeet) || path.some((p, i) =>
        p.x !== first.x + i * dx || p.y !== first.y + i * dy || p.z !== first.z)) throw fail()
  }
  return { path, distanceFeet: v.distanceFeet, stoppedEarly: v.stoppedEarly }
}

export function checkedDisplacement(v: unknown, view: SkirmishView, who: string, intent: Effect,
  preview: DisplacementResult): DisplacementAccepted {
  if (!record(v) || v.revision !== view.revision + 1) throw new Error('Unexpected displacement revision.')
  const result = checkedEffect(v.result, view, who, intent)
  if (result.distanceFeet !== preview.distanceFeet || result.stoppedEarly !== preview.stoppedEarly ||
    result.path.length !== preview.path.length || result.path.some((p, i) => coord(p) !== coord(preview.path[i])))
    throw new Error('Displacement changed after preview.')
  return { revision: view.revision + 1, result,
    combatants: checkedChange(v.combatants, view, who, { position: result.path[result.path.length - 1] }) }
}

/** The log entry must say exactly what was asked for, from where the creature really was. */
export function checkedOverride(v: unknown, view: SkirmishView, who: string, { change, reason }: OverrideIntent): OverrideAccepted {
  const revision = view.revision + 1
  if (!record(v) || v.revision !== revision) throw new Error('Unexpected override.')
  const mover = moverIn(view, who)
  const place = change.kind === 'place'
  const entry = checkedEntry(v.entry, view.combatants, view.document)
  const logged = entry.change
  const matches = logged.kind === 'place'
    ? place && coord(logged.from) === coord(mover.position) && coord(logged.to) === coord(change.at)
    : !place && logged.fromFeet === mover.remainingFeet && logged.toFeet === change.remainingFeet
  if (!matches || entry.revision !== revision || entry.combatantId !== who || entry.reason !== reason.trim())
    throw new Error('Unexpected override.')
  return { revision, entry,
    combatants: checkedChange(v.combatants, view, who, place ? { position: change.at } : { remainingFeet: change.remainingFeet }) }
}

export async function localSkirmishes() {
  const [send, maps, profiles] = await Promise.all([localEditor(), localLibrary(), profileLibrary()])
  if (!send || !maps || !profiles) return null
  const creature = (view: SkirmishView, who: string) => '/api/v1/skirmishes/' + view.id + '/combatants/' + who
  const travel = (view: SkirmishView, who: string, mode: Travel) =>
    creature(view, who) + (mode === 'flight' ? '/flight' : '')
  return {
    maps, profiles,
    async range(view: SkirmishView, who: string, mode: Travel) {
      return checkedRange(await send(travel(view, who, mode) + '/range'), view, who, mode)
    },
    async preview(view: SkirmishView, range: MoveRange, who: string, destination: MapCell, mode: Travel) {
      const body: WalkIntent = { destination }
      const v = await send(travel(view, who, mode) + '/preview', 'POST', body, view.revision)
      if (!record(v) || v.revision !== view.revision) throw stale()
      return checkedRoute(v.path, view, range, who, destination, mode)
    },
    async move(view: SkirmishView, range: MoveRange, who: string, destination: MapCell, mode: Travel) {
      const body: WalkIntent = { destination }
      const v = await send(travel(view, who, mode) + '/move', 'POST', body, view.revision)
      return checkedMove(v, view, range, who, destination, mode)
    },
    async measure(view: SkirmishView, who: string, intent: Effect) {
      const v = await send(creature(view, who) + '/' + intent.kind + '/preview', 'POST', intent.body, view.revision)
      if (!record(v) || v.revision !== view.revision) throw stale()
      return checkedEffect(v.result, view, who, intent)
    },
    async displace(view: SkirmishView, who: string, intent: Effect, preview: DisplacementResult) {
      const v = await send(creature(view, who) + '/' + intent.kind, 'POST', intent.body, view.revision)
      return checkedDisplacement(v, view, who, intent, preview)
    },
    async override(view: SkirmishView, who: string, change: OverrideChange, reason: string) {
      const body: OverrideIntent = { change, reason }
      return checkedOverride(await send(creature(view, who) + '/override', 'POST', body, view.revision), view, who, body)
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
