import type { ActiveCondition, ConditionBoundary, ConditionDuration, ConditionKind, ConditionSpec } from '../../../../../shared/protocol'
import { record } from '../../services/localEditor'

export const labels: Record<ConditionKind, string> = {
  grappled: 'Grappled', stunned: 'Stunned', prone: 'Prone', poisoned: 'Poisoned',
  burning: 'Burning', concentrating: 'Concentrating', custom: 'Custom',
}
export const boundaries: Record<ConditionBoundary, string> = {
  targetStart: 'Start of target turn', targetEnd: 'End of target turn',
  sourceStart: 'Start of source turn', sourceEnd: 'End of source turn', roundStart: 'Start of round',
}
export const kinds = Object.keys(labels).filter((k): k is ConditionKind => Object.hasOwn(labels, k))
export const timing = Object.keys(boundaries).filter((k): k is ConditionBoundary => Object.hasOwn(boundaries, k))
export const stopsMovement = (kind: ConditionKind) => kind === 'grappled' || kind === 'stunned'
export const expiry = (d: ConditionDuration | null) => d ? boundaries[d.boundary] + ' · ' + d.remaining + ' left' : 'Until removed'
export const validNote = (s: string) => new TextEncoder().encode(s).length <= 120 && !/\p{Cc}/u.test(s)
const bad = () => new Error('Invalid saved condition.')

export function conditionId(n: unknown, max = 2147483647) {
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 3 || n > max) throw bad()
  return n
}

export function conditionEdit(v: Record<string, unknown>) {
  const { duration, note } = v
  if (typeof note !== 'string' || !validNote(note)) throw bad()
  if (duration === null) return { duration, note }
  if (!record(duration)) throw bad()
  const boundary = timing.find(b => b === duration.boundary)
  const remaining = duration.remaining
  if (!boundary || typeof remaining !== 'number' || !Number.isInteger(remaining) || remaining < 1 || remaining > 999) throw bad()
  return { duration: { boundary, remaining }, note }
}

export function conditionSpec(v: unknown, roster: string[]): ConditionSpec {
  if (!record(v)) throw bad()
  const kind = kinds.find(k => k === v.kind)
  const { targetId, sourceId, concentrationId } = v
  const { duration, note } = conditionEdit(v)
  if (!kind || typeof targetId !== 'string' || !roster.includes(targetId)
    || (sourceId !== null && (typeof sourceId !== 'string' || !roster.includes(sourceId)))
    || (kind === 'custom' && !note.trim())
    || (kind === 'concentrating' && (sourceId !== targetId || concentrationId !== null))
    || (sourceId === null && (concentrationId !== null || duration?.boundary.startsWith('source')))) throw bad()
  return { kind, targetId, sourceId, duration, note, concentrationId: concentrationId === null ? null : conditionId(concentrationId) }
}

export function checkedConditions(data: unknown, roster: string[], revision: number) {
  if (!Array.isArray(data) || data.length > 64) throw bad()
  const rows: ActiveCondition[] = []
  for (const item of data) {
    if (!record(item)) throw bad()
    const id = conditionId(item.id, revision)
    const effect = conditionSpec(item.effect, roster)
    if (id <= (rows.at(-1)?.id ?? 0)
      || (effect.concentrationId !== null && !rows.some(c => c.id === effect.concentrationId
        && c.effect.kind === 'concentrating' && c.effect.targetId === effect.sourceId))
      || rows.some(c => c.effect.targetId === effect.targetId && c.effect.kind === effect.kind
        && c.effect.sourceId === effect.sourceId && (effect.kind !== 'custom' || c.effect.note.trim() === effect.note.trim()))) throw bad()
    rows.push({ id, effect })
  }
  return rows
}
