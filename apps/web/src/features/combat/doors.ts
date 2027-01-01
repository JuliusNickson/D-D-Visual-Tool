import type { CombatView, DoorState, MapCell, MapEdge } from '../../../../../shared/protocol'
import { covers, spaceOf, type Space } from '../skirmish/roster'

export type Door = {
  id: string
  edge: MapEdge
  state: DoorState
  /** The squares on either side. One may be outside the map. */
  squares: [MapCell, MapCell]
}

export const stateNames: Record<DoorState, string> = { open: 'Open', closed: 'Closed', locked: 'Locked' }
export const sideNames: Record<MapEdge['side'], string> = {
  positiveX: 'east', negativeX: 'west', positiveY: 'south', negativeY: 'north',
}
const steps: Record<MapEdge['side'], [number, number]> = {
  positiveX: [1, 0], negativeX: [-1, 0], positiveY: [0, 1], negativeY: [0, -1],
}

export function edgeCells({ at, side }: MapEdge): [MapCell, MapCell] {
  const [dx, dy] = steps[side]
  return [at, { ...at, x: at.x + dx, y: at.y + dy }]
}

export function doorsOf({ document, lockedDoors }: Pick<CombatView, 'document' | 'lockedDoors'>): Door[] {
  const locked = new Set(lockedDoors)
  return document.mapData.edges.filter(e => e.kind === 'door').map(edge => {
    const { id } = edge
    return { id, edge, state: locked.has(id) ? 'locked' : edge.state === 'open' ? 'open' : 'closed',
      squares: edgeCells(edge) }
  })
}

const touching = (space: Space, door: Door) => door.squares.filter(at => covers(space, at)).length
export const beside = (space: Space, door: Door) => touching(space, door) > 0

export type DoorUse = {
  open: boolean
  cost: 'free' | 'action'
  /** Why the server would refuse, if it is already clear from the confirmed view. */
  problem: string | null
}

/** What the current creature can do with a door. The server still decides. */
export function doorUse(view: CombatView, door: Door, name: (id: string) => string): DoorUse | null {
  const actor = view.combatants.find(c => c.id === view.current)
  const turn = view.order.find(t => t.combatantId === view.current)
  if (view.phase !== 'active' || !actor || !turn) return null
  const problem = !beside(spaceOf(actor), door) ? name(actor.id) + ' must stand next to the door.'
    : door.state === 'locked' ? 'Locked. The DM can unlock it.'
    : door.state === 'open' && blocker(view, door) ? 'A creature is standing in the doorway.'
    : !turn.interaction && !turn.action ? 'No free interaction or action left this turn.' : null
  return { open: door.state !== 'open', cost: turn.interaction ? 'free' : 'action', problem }
}

/** A creature wide enough to stand on both sides keeps the door open. */
export const blocker = (view: CombatView, door: Door) => view.combatants.find(c => touching(spaceOf(c), door) === 2)

/** DM changes available from each state. Unlocking leaves the door closed. */
export const rulings: Record<DoorState, [DoorState, string][]> = {
  open: [['closed', 'DM close'], ['locked', 'DM lock']],
  closed: [['open', 'DM open'], ['locked', 'DM lock']],
  locked: [['closed', 'DM unlock'], ['open', 'DM open']],
}
