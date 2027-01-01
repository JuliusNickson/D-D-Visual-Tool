import type { CombatCommand, CombatEvent, CombatHistory, CombatOutcome, CombatView, DamageKind, MapCell } from '../../../../../shared/protocol'
import { conditionId, conditionEdit, conditionSpec, expiry, labels } from './conditions'
import { mapObjects } from './terrain'
import { record, uuid } from '../../services/localEditor'
import { damageTypes, dice, signed } from '../profiles/profile'

export const MAX_HP = 99999
export const MAX_REASON = 200
export const HISTORY_PAGE = 50

const whole = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max
const hp = (n: unknown, min = 0) => {
  if (!whole(n, min, MAX_HP)) throw new Error('Invalid hit points in the combat log.')
  return n
}
const oneOf = <T extends string>(value: unknown, options: readonly T[]): T => {
  const found = options.find(o => o === value)
  if (found === undefined) throw new Error('Unexpected combat log entry.')
  return found
}
const damageType = (value: unknown): DamageKind => oneOf(value, damageTypes)

function cell(v: unknown): MapCell {
  if (!record(v) || ![v.x, v.y, v.z].every(n => Number.isInteger(n))) throw new Error('Invalid position in the combat log.')
  return { x: Number(v.x), y: Number(v.y), z: Number(v.z) }
}

function checkedCommand(v: unknown, view: CombatView): CombatCommand {
  if (!record(v)) throw new Error('Unexpected combat log entry.')
  const member = (id: unknown) => oneOf(id, view.combatants.map(c => c.id))
  const { edges, props } = mapObjects(view)
  const door = (id: unknown) => oneOf(id, edges.filter(e => e.kind === 'door').map(e => e.id))
  const object = (id: unknown) => oneOf(id, [...edges, ...props].map(o => o.id))
  switch (v.kind) {
    case 'useDoor':
      if (typeof v.open !== 'boolean') throw new Error('Unexpected combat log entry.')
      return { kind: v.kind, combatantId: member(v.combatantId), doorId: door(v.doorId), open: v.open }
    case 'setDoor': return { kind: v.kind, doorId: door(v.doorId), state: oneOf(v.state, ['open', 'closed', 'locked'] as const) }
    case 'setObjectHp': return { kind: v.kind, objectId: object(v.objectId), currentHp: hp(v.currentHp, 1), maximumHp: hp(v.maximumHp, 1) }
    case 'damageObject': return { kind: v.kind, objectId: object(v.objectId), amount: hp(v.amount, 1) }
    case 'breakObject': return { kind: v.kind, objectId: object(v.objectId) }
    case 'setBreakTrigger':
      if (!Array.isArray(v.cells) || v.cells.length > 64) throw new Error('Unexpected break trigger.')
      return { kind: v.kind, objectId: object(v.objectId), cells: v.cells.map(cell) }
    case 'collapseFloor':
      if (!Array.isArray(v.cells) || !whole(v.cells.length, 1, 256)) throw new Error('Unexpected combat log entry.')
      return { kind: v.kind, cells: v.cells.map(cell) }
    case 'landCreature': return { kind: v.kind, combatantId: member(v.combatantId), destination: cell(v.destination), damage: hp(v.damage) }
    case 'applyCondition': return { kind: v.kind, effect: conditionSpec(v.effect, view.combatants.map(c => c.id)) }
    case 'editCondition': return { kind: v.kind, conditionId: conditionId(v.conditionId), ...conditionEdit(v) }
    case 'removeCondition': return { kind: v.kind, conditionId: conditionId(v.conditionId) }
    case 'start': case 'pause': case 'resume': case 'endCombat': return { kind: v.kind }
    case 'endTurn': return { kind: v.kind, combatantId: member(v.combatantId) }
    case 'spend': return { kind: v.kind, combatantId: member(v.combatantId),
      resource: oneOf(v.resource, ['action', 'bonusAction', 'reaction'] as const) }
    case 'damage': case 'heal': return { kind: v.kind, combatantId: member(v.combatantId), amount: hp(v.amount, 1) }
    case 'setTemporaryHp': return { kind: v.kind, combatantId: member(v.combatantId), amount: hp(v.amount) }
    case 'adjudicate': return { kind: v.kind, combatantId: member(v.combatantId),
      status: oneOf(v.status, ['pending', 'unconscious', 'defeated'] as const) }
    case 'walk': case 'fly': return { kind: v.kind, combatantId: member(v.combatantId), destination: cell(v.destination) }
    case 'typedDamage': {
      if (!Array.isArray(v.parts) || !whole(v.parts.length, 1, 32)) throw new Error('Unexpected combat log entry.')
      return { kind: v.kind, combatantId: member(v.combatantId), parts: v.parts.map((p: unknown) => {
        if (!record(p)) throw new Error('Unexpected combat log entry.')
        return { damageType: damageType(p.damageType), amount: hp(p.amount, 1) }
      }) }
    }
    case 'overrideHp':
      if (typeof v.reason !== 'string' || !v.reason.trim()) throw new Error('Missing reason in the combat log.')
      return { kind: v.kind, combatantId: member(v.combatantId), currentHp: hp(v.currentHp), temporaryHp: hp(v.temporaryHp), reason: v.reason }
    case 'roll': {
      if (!whole(v.diceCount, 1, 100) || !whole(v.dieSides, 4, 100) || !dice.includes(v.dieSides) || !whole(v.bonus, -100, 100))
        throw new Error('Unexpected dice in the combat log.')
      const roll = { kind: v.kind, diceCount: v.diceCount, dieSides: v.dieSides, bonus: v.bonus } as const
      if (v.target === undefined) return roll
      if (!record(v.target)) throw new Error('Unexpected combat log entry.')
      return { ...roll, target: { combatantId: member(v.target.combatantId), damageType: damageType(v.target.damageType) } }
    }
    default: throw new Error('Unexpected combat log entry.')
  }
}

function lostSupport(ids: unknown): string[] {
  if (!Array.isArray(ids) || ids.length > 32) throw new Error('Unexpected fall result.')
  return ids.map((id: unknown) => {
    if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Unexpected fall result.')
    return id
  })
}

/** Match a server result to its command. Never fill in or recalculate a missing one. */
export function checkedOutcome(v: unknown, command: CombatCommand | null): CombatOutcome | undefined {
  const bad = () => new Error('Unexpected combat result.')
  if (command?.kind === 'removeCondition' || (record(v) && v.kind === 'conditionsRemoved')) {
    if (!record(v) || v.kind !== 'conditionsRemoved' || !Array.isArray(v.conditionIds)
      || !whole(v.conditionIds.length, 1, 64)) throw bad()
    const conditionIds = v.conditionIds.map((id: unknown) => conditionId(id))
    if (conditionIds.some((n, i) => i > 0 && n <= conditionIds[i - 1])
      || !(command?.kind === 'endTurn' || (command?.kind === 'applyCondition' && command.effect.kind === 'concentrating')
        || (command?.kind === 'removeCondition' && command.conditionId === conditionIds[0]))) throw bad()
    return { kind: 'conditionsRemoved', conditionIds }
  }
  if (command?.kind === 'roll') {
    if (!record(v) || v.kind !== 'roll' || !Array.isArray(v.faces) || v.faces.length !== command.diceCount) throw bad()
    const faces = v.faces.map((face: unknown) => {
      if (!whole(face, 1, command.dieSides)) throw bad()
      return face
    })
    const { total, damage } = v
    if (total !== faces.reduce((sum, face) => sum + face, command.bonus)) throw bad()
    if (command.target ? !whole(damage, 0, Math.max(0, total) * 2) : damage !== null) throw bad()
    return { kind: 'roll', faces, total, damage: typeof damage === 'number' ? damage : null }
  }
  if (command?.kind === 'useDoor') {
    if (!record(v) || v.kind !== 'doorUsed' || typeof v.actionSpent !== 'boolean') throw bad()
    return { kind: 'doorUsed', actionSpent: v.actionSpent }
  }
  if (record(v) && v.kind === 'triggeredCollapse') {
    if ((command?.kind !== 'damageObject' && command?.kind !== 'breakObject')
      || !Array.isArray(v.cells) || !whole(v.cells.length, 1, 64)) throw bad()
    return { kind: v.kind, cells: v.cells.map(cell), unsupported: lostSupport(v.unsupported) }
  }
  if (command?.kind === 'damageObject') {
    if (!record(v) || v.kind !== 'objectDamaged') throw bad()
    return { kind: 'objectDamaged', remainingHp: hp(v.remainingHp) }
  }
  if (command?.kind === 'collapseFloor') {
    if (!record(v) || v.kind !== 'floorCollapsed') throw bad()
    return { kind: 'floorCollapsed', unsupported: lostSupport(v.unsupported) }
  }
  if (command?.kind === 'overrideHp') {
    if (!record(v) || v.kind !== 'overrideHp' || v.currentHp !== command.currentHp || v.temporaryHp !== command.temporaryHp) throw bad()
    return { kind: 'overrideHp', previousHp: hp(v.previousHp), previousTemporaryHp: hp(v.previousTemporaryHp),
      currentHp: command.currentHp, temporaryHp: command.temporaryHp }
  }
  if (v !== undefined) throw bad()
  return undefined
}

/** Newest first without gaps. A missing or repeated entry is an error, not something to hide. */
export function checkedHistory(v: unknown, view: CombatView, before?: number): CombatHistory {
  if (!record(v) || !whole(v.revision, view.revision, 2147483647) || !Array.isArray(v.events)
    || !whole(v.events.length, 1, HISTORY_PAGE)) throw new Error('Unexpected combat log.')
  const newest = before ? before - 1 : v.revision
  const events = v.events.map((e: unknown, i): CombatEvent => {
    if (!record(e) || e.revision !== newest - i || typeof e.at !== 'string' || Number.isNaN(Date.parse(e.at))
      || (e.command === null) !== (e.revision === 1)) throw new Error('Incomplete combat log.')
    const command = e.command === null ? null : checkedCommand(e.command, view)
    const outcome = checkedOutcome(e.outcome, command)
    return { revision: newest - i, at: e.at, command, ...(outcome && { outcome }) }
  })
  return { revision: v.revision, events }
}

export const diceName = (count: number, sides: number, bonus: number) => count + 'd' + sides + (bonus ? signed(bonus) : '')

export type Names = { creature: (id: string) => string; place: (at: MapCell) => string; object: (id: string) => string }

/** One sentence per confirmed change. Amounts come from the command or the server's result. */
export function describe(command: CombatCommand | null, outcome: CombatOutcome | undefined, { creature, place, object }: Names): string {
  if (!command) return 'Combat created.'
  if (outcome?.kind === 'triggeredCollapse' && (command.kind === 'breakObject' || command.kind === 'damageObject')) {
    const fell = outcome.unsupported.map(creature)
    return (command.kind === 'damageObject' ? command.amount + ' damage broke ' : 'DM broke ') + object(command.objectId) +
      '. Linked floor collapsed at ' + outcome.cells.map(place).join(', ') + '.' +
      (fell.length ? ' No floor under ' + fell.join(', ') + '.' : '')
  }
  const removed = outcome?.kind === 'conditionsRemoved'
    ? ' Removed ' + outcome.conditionIds.map(id => '#' + id).join(', ') + '.' : ''
  switch (command.kind) {
    case 'applyCondition': {
      const e = command.effect
      const source = e.sourceId ? ' from ' + creature(e.sourceId) : ''
      return labels[e.kind] + ' on ' + creature(e.targetId) + source + ' · ' + expiry(e.duration)
        + (e.concentrationId ? ' · Linked to #' + e.concentrationId : '') + (e.note ? ' · ' + e.note : '') + removed
    }
    case 'editCondition': return 'Edited #' + command.conditionId + ' · ' + expiry(command.duration) + (command.note ? ' · ' + command.note : '')
    case 'removeCondition': return removed.trim() || 'Removed #' + command.conditionId + '.'
    case 'setDoor': return 'DM ' + { open: 'opened', closed: 'closed', locked: 'locked' }[command.state] + ' ' + object(command.doorId) + '.'
    case 'setBreakTrigger': return command.cells.length
      ? 'Linked ' + object(command.objectId) + ' to ' + command.cells.map(place).join(', ') + '.'
      : 'Removed the collapse link from ' + object(command.objectId) + '.'
    case 'setObjectHp': return 'DM set ' + object(command.objectId) + ' to ' + command.currentHp + ' of ' + command.maximumHp + ' HP.'
    case 'damageObject': {
      const left = outcome?.kind === 'objectDamaged' ? outcome.remainingHp : null
      return command.amount + ' damage to ' + object(command.objectId) + '.' + (left === null ? '' : left ? ' ' + left + ' HP left.' : ' It broke.')
    }
    case 'breakObject': return 'DM broke ' + object(command.objectId) + '.'
    case 'collapseFloor': {
      const fell = outcome?.kind === 'floorCollapsed' ? outcome.unsupported.map(creature) : []
      return 'Floor collapsed at ' + command.cells.map(place).join(', ') + '.' + (fell.length ? ' No floor under ' + fell.join(', ') + '.' : '')
    }
    case 'start': return 'Combat started.'
    case 'pause': return 'Combat paused.'
    case 'resume': return 'Combat resumed.'
    case 'endCombat': return 'Combat ended.'
    case 'roll': {
      const name = 'Rolled ' + diceName(command.diceCount, command.dieSides, command.bonus)
      if (outcome?.kind !== 'roll') return name + '.'
      const result = name + ': ' + outcome.faces.join(', ') + '. Total ' + outcome.total + '.'
      return command.target
        ? result + ' ' + outcome.damage + ' ' + command.target.damageType + ' damage to ' + creature(command.target.combatantId) + ' after defenses.'
        : result
    }
  }
  const who = creature(command.combatantId)
  switch (command.kind) {
    case 'endTurn': return who + '’s turn ended.' + removed
    case 'useDoor': return who + (command.open ? ' opened' : ' closed') + ' ' + object(command.doorId)
      + (outcome?.kind === 'doorUsed' && outcome.actionSpent ? ' with an action.' : '.')
    case 'spend': return who + ' used ' + { action: 'an action', bonusAction: 'a bonus action', reaction: 'a reaction' }[command.resource] + '.'
    case 'walk': return who + ' walked to ' + place(command.destination) + '.'
    case 'landCreature': return who + ' landed at ' + place(command.destination) + (command.damage ? ' and took ' + command.damage + ' damage.' : '.')
    case 'fly': return who + ' flew to ' + place(command.destination) + '.'
    case 'damage': return command.amount + ' final damage to ' + who + '.'
    case 'typedDamage': return command.parts.map(p => p.amount + ' ' + p.damageType).join(' + ') + ' damage to ' + who + ' before defenses.'
    case 'heal': return who + ' was healed for ' + command.amount + '.'
    case 'setTemporaryHp': return who + '’s temporary HP was set to ' + command.amount + '.'
    case 'adjudicate': return command.status === 'pending' ? who + '’s outcome is pending again.' : who + ' was marked ' + command.status + '.'
    case 'overrideHp': {
      const change = who + ' corrected to ' + command.currentHp + ' HP and ' + command.temporaryHp + ' temp'
      return outcome?.kind === 'overrideHp'
        ? change + ', from ' + outcome.previousHp + ' HP and ' + outcome.previousTemporaryHp + ' temp.' : change + '.'
    }
  }
}
