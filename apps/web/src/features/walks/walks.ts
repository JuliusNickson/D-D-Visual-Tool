import { localEditor, record, uuid } from '../../services/localEditor'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { MapCell, StartWalk, WalkAccepted, WalkIntent, WalkPoint, WalkPreview, WalkView } from '../../../../../shared/protocol'

export type WalkApi = NonNullable<Awaited<ReturnType<typeof localWalks>>>

/** x, y and z together identify a surface. Two floors can share x and y. */
export const cellKey = ({ x, y, z }: MapCell) => x + ',' + y + ',' + z

const surfaces = new Set(lanternTavern.mapData.surfaces.map(cellKey))
const whole = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min
const same = (a: MapCell, b: MapCell) => cellKey(a) === cellKey(b)

export function costTo(view: WalkView, cell: MapCell) {
  return view.reachable.find(p => same(p.cell, cell))?.costFeet
}

function checkedCell(v: unknown): MapCell {
  if (record(v) && Number.isInteger(v.x) && Number.isInteger(v.y) && Number.isInteger(v.z)) {
    const cell = { x: Number(v.x), y: Number(v.y), z: Number(v.z) }
    if (surfaces.has(cellKey(cell))) return cell
  }
  throw new Error('Unexpected walk position.')
}

function checkedPoint(v: unknown): WalkPoint {
  if (!record(v) || !whole(v.costFeet, 0)) throw new Error('Unexpected walk cost.')
  return { cell: checkedCell(v.cell), costFeet: v.costFeet }
}

export function checkedView(v: unknown, id?: string): WalkView {
  if (!record(v) || typeof v.id !== 'string' || !uuid.test(v.id) || (id && v.id !== id)
    || !whole(v.revision, 1) || v.scenario !== 'lantern_tavern' || !whole(v.remainingFeet, 0)
    || !Array.isArray(v.reachable) || v.reachable.length > surfaces.size) throw new Error('Unexpected walk response.')
  const position = checkedCell(v.position)
  const reachable = v.reachable.map(checkedPoint)
  const seen = new Set([cellKey(position)])
  for (const { cell, costFeet } of reachable) {
    if (seen.has(cellKey(cell)) || costFeet < 1 || costFeet > v.remainingFeet) throw new Error('Unexpected reachable tile.')
    seen.add(cellKey(cell))
  }
  return { id: v.id, revision: v.revision, scenario: v.scenario, position, remainingFeet: v.remainingFeet, reachable }
}

/** Every prefix of a shortest route must match Rust's listed cost for that surface. */
function checkedPath(v: unknown, view: WalkView, to: MapCell): WalkPoint[] {
  const path = Array.isArray(v) && v.length <= surfaces.size ? v.map(checkedPoint) : []
  const first = path[0]
  const last = path.at(-1)
  if (!first || !last || path.length < 2 || first.costFeet !== 0 || !same(first.cell, view.position)
    || !same(last.cell, to)) throw new Error('Unexpected route.')
  for (let i = 1; i < path.length; i++) {
    const { cell, costFeet } = path[i]
    if (costFeet <= path[i - 1].costFeet || costFeet !== costTo(view, cell)) throw new Error('Unexpected route.')
  }
  return path
}

export function checkedPreview(v: unknown, view: WalkView, to: MapCell): WalkPreview {
  if (!record(v) || v.id !== view.id || v.revision !== view.revision) throw new Error('This route is out of date.')
  return { id: view.id, revision: view.revision, path: checkedPath(v.path, view, to) }
}

export function checkedMove(v: unknown, view: WalkView, to: MapCell): WalkAccepted {
  if (!record(v)) throw new Error('Unexpected move response.')
  const path = checkedPath(v.path, view, to)
  const next = checkedView(v.view, view.id)
  if (next.revision !== view.revision + 1 || !same(next.position, to)
    || next.remainingFeet !== view.remainingFeet - path[path.length - 1].costFeet) throw new Error('Unexpected move response.')
  return { view: next, path }
}

const root = '/api/v1/walks'
export async function localWalks() {
  const send = await localEditor()
  if (!send) return null
  return {
    async start() {
      const body: StartWalk = { scenario: 'lantern_tavern' }
      return checkedView(await send(root, 'POST', body))
    },
    read: async (id: string) => checkedView(await send(root + '/' + id), id),
    async preview(view: WalkView, destination: MapCell) {
      const body: WalkIntent = { destination }
      return checkedPreview(await send(root + '/' + view.id + '/preview', 'POST', body, view.revision), view, destination)
    },
    async move(view: WalkView, destination: MapCell) {
      const body: WalkIntent = { destination }
      return checkedMove(await send(root + '/' + view.id + '/move', 'POST', body, view.revision), view, destination)
    },
  }
}
