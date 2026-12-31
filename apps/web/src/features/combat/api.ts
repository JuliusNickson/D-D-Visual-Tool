import type { CombatCommand, CombatIntent, CombatTurn, CombatView, DownStatus, CreateCombat, MapTemplate, SavedTemplate } from '../../../../../shared/protocol'
import { localEditor, record, uuid } from '../../services/localEditor'
import { coord } from '../maps/geometry'
import { checkedDocument } from '../maps/portable'
import { checkedRoster, type Placed } from '../skirmish/roster'
import { checkedConditions, stopsMovement } from './conditions'
import { checkedTerrain } from './terrain'
import { checkedHistory, checkedOutcome } from './history'

export const downLabels: Record<DownStatus, string> = {
  pending: 'Down', unconscious: 'Unconscious', defeated: 'Defeated',
}

const integer = (n: unknown, min = 1): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= min && n <= 2147483647

export const validScore = (s: string) => /^-?\d+$/.test(s) && integer(Number(s), -2147483648)

function turn(t: unknown): CombatTurn {
  if (!record(t) || typeof t.combatantId !== 'string' || !integer(t.initiative, -2147483648)
    || !integer(t.maximumHp) || t.maximumHp > 99999 || !integer(t.currentHp, 0) || t.currentHp > t.maximumHp
    || (t.downStatus !== null && t.downStatus !== 'pending' && t.downStatus !== 'unconscious' && t.downStatus !== 'defeated')
    || ((t.currentHp === 0) !== (t.downStatus !== null))
    || !integer(t.temporaryHp, 0) || t.temporaryHp > 99999
    || typeof t.action !== 'boolean' || typeof t.bonusAction !== 'boolean' || typeof t.reaction !== 'boolean'
    || typeof t.interaction !== 'boolean')
    throw new Error('Invalid turn resources.')
  return { combatantId: t.combatantId, initiative: t.initiative, currentHp: t.currentHp, maximumHp: t.maximumHp,
    downStatus: t.downStatus, temporaryHp: t.temporaryHp, action: t.action, bonusAction: t.bonusAction, reaction: t.reaction,
    interaction: t.interaction }
}

// The map can only show a locked door as closed.
function checkedLocks(v: unknown, { mapData }: MapTemplate): string[] {
  const closed = new Set(mapData.edges.filter(e => e.kind === 'door' && e.state === 'closed').map(e => e.id))
  if (!Array.isArray(v) || new Set(v).size !== v.length || v.some(id => !closed.has(id))) throw new Error('Invalid locked doors.')
  return v
}

export function checkedCombat(v: unknown, expected?: string): CombatView {
  if (!record(v) || typeof v.id !== 'string' || !uuid.test(v.id) || (expected && v.id !== expected)
    || typeof v.templateId !== 'string' || !uuid.test(v.templateId) || !integer(v.sourceRevision)
    || !integer(v.revision) || !integer(v.round, 0)) throw new Error('Unexpected combat response.')
  const { id, templateId, sourceRevision, revision, round, phase, current } = v
  const document = checkedDocument(v.document)
  const lockedDoors = checkedLocks(v.lockedDoors, document)
  const terrain = checkedTerrain(v.terrain, document)
  const combatants = checkedRoster(v.combatants, document, terrain.unsupported)
  const index = (key: string) => combatants.findIndex(c => c.id === key)
  if (!Array.isArray(v.order) || v.order.length !== combatants.length) throw new Error('Incomplete initiative order.')
  const order = v.order.map(turn)
  if (new Set(order.map(t => t.combatantId)).size !== order.length || order.some((t, i) => {
    const prev = order[i - 1]
    return index(t.combatantId) < 0 || (prev && (prev.initiative < t.initiative
      || (prev.initiative === t.initiative && index(prev.combatantId) > index(t.combatantId))))
  })) throw new Error('Invalid initiative order.')
  if ((phase !== 'draft' && phase !== 'active' && phase !== 'paused' && phase !== 'completed')
    || (current !== null && (typeof current !== 'string' || index(current) < 0))
    || ((phase === 'active' || phase === 'paused') !== (current !== null))
    || (phase === 'draft') !== (round === 0) || (phase === 'draft') !== (revision === 1)
    || combatants.some(c => c.remainingFeet > c.speedFeet)
    || (phase === 'draft' && (order.some(t => t.currentHp !== t.maximumHp || t.temporaryHp !== 0 || !t.action || !t.bonusAction || !t.reaction || !t.interaction)
      || combatants.some(c => c.remainingFeet !== c.speedFeet || c.remainingFlightFeet !== c.flightSpeedFeet))))
    throw new Error('Invalid combat state.')
  const conditions = checkedConditions(v.conditions, combatants.map(c => c.id), revision)
  for (const { effect } of conditions) {
    const c = combatants[index(effect.targetId)]
    if (stopsMovement(effect.kind) && (c.speedFeet || c.flightSpeedFeet || c.remainingFeet || c.remainingFlightFeet))
      throw new Error('Invalid movement for immobilized creature.')
  }
  return { id, templateId, sourceRevision, revision, round, phase, current, document, lockedDoors, terrain, combatants, order, conditions }
}

export function checkedReceipt(data: unknown, accepted: number, id?: string) {
  if (!record(data) || data.acceptedRevision !== accepted) throw new Error('Unexpected combat receipt.')
  const view = checkedCombat(data.combat, id)
  if (data.revision !== view.revision || view.revision < accepted) throw new Error('Unexpected combat revision.')
  return view
}

export async function connect() {
  const send = await localEditor()
  if (!send) throw new Error('Saved combat needs the local editor API and PostgreSQL.')
  return send
}

// Keep the same request ID if the DM retries a creation after losing its reply.
export function draftCreator() {
  let previous = ''
  let requestId = ''
  return async (map: SavedTemplate, placed: Placed[], scores: Record<string, string>) => {
    const combatants = placed.map(({ profileId, profileRevision, at, key }) =>
      ({ profileId, profileRevision, at, initiative: Number(scores[key]) }))
    const signature = JSON.stringify([map.id, map.revision, combatants])
    if (signature !== previous) {
      previous = signature
      requestId = crypto.randomUUID()
    }
    const body: CreateCombat = { requestId, expectedRevision: map.revision, combatants }
    const send = await connect()
    const view = checkedReceipt(await send('/api/v1/map-templates/' + map.id + '/combats', 'POST', body), 1)
    if (view.templateId !== map.id || view.sourceRevision !== map.revision || view.combatants.length !== placed.length
      || view.combatants.some((c, i) => c.name !== placed[i].name || c.kind !== placed[i].kind
        || c.sizeCells !== placed[i].sizeCells || c.speedFeet !== placed[i].speedFeet || c.flightSpeedFeet !== placed[i].flightSpeedFeet
        || view.order.find(t => t.combatantId === c.id)?.initiative !== combatants[i].initiative
        || (view.revision === 1 && coord(c.position) !== coord(placed[i].at)))) throw new Error('Unexpected combat roster.')
    return view
  }
}

const path = (id: string) => '/api/v1/combats/' + id

export async function readCombat(id: string) {
  if (!uuid.test(id)) throw new Error('Invalid combat ID.')
  const send = await connect()
  return checkedCombat(await send(path(id)), id)
}

export const logKey = (id: string) => ['combat-log', id]

/** Accepted changes older than `before`, or the newest ones. */
export async function readHistory(view: CombatView, before?: number) {
  const send = await connect()
  return checkedHistory(await send(path(view.id) + '/history' + (before ? '?before=' + before : '')), view, before)
}

export async function command(view: CombatView, action: CombatCommand) {
  const send = await connect()
  const intent: CombatIntent = { requestId: crypto.randomUUID(), command: action }
  const data = await send(path(view.id) + '/commands', 'POST', intent, view.revision)
  const next = checkedReceipt(data, view.revision + 1, view.id)
  if (next.templateId !== view.templateId || next.sourceRevision !== view.sourceRevision
    || next.order.length !== view.order.length || next.order.some((t, i) =>
      t.combatantId !== view.order[i].combatantId || t.initiative !== view.order[i].initiative || t.maximumHp !== view.order[i].maximumHp))
    throw new Error('The saved roster changed unexpectedly.')
  return { view: next, outcome: checkedOutcome(record(data) ? data.outcome : undefined, action) }
}
