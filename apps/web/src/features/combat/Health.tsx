import { useState } from 'react'
import type { CombatCommand, CombatTurn, DamageKind } from '../../../../../shared/protocol'
import { damageTypes } from '../profiles/profile'
import { downLabels } from './api'

type Part = { damageType: DamageKind; input: string }
const blankPart = (): Part => ({ damageType: 'slashing', input: '' })
type Adjustment = 'typedDamage' | Extract<CombatCommand, { amount: number }>['kind']

export function Health({ turn, name, active, locked, send }: {
  turn: CombatTurn
  name: string
  active: boolean
  locked: boolean
  send: (command: CombatCommand) => void
}) {
  const { currentHp, maximumHp, temporaryHp, combatantId } = turn
  const [kind, setKind] = useState<Adjustment>('damage')
  const [parts, setParts] = useState<Part[]>([blankPart()])
  const update = (i: number, patch: Partial<Part>) =>
    setParts(parts.map((part, n) => n === i ? { ...part, ...patch } : part))
  const [input, setInput] = useState('')
  const amount = /^\d{1,5}$/.test(input) ? Number(input) : NaN
  const canHit = currentHp + temporaryHp > 0
  const valid = kind === 'typedDamage' ? canHit && parts.every(p => /^\d{1,5}$/.test(p.input) && Number(p.input) > 0)
    : kind === 'setTemporaryHp' ? amount >= 0 && amount !== temporaryHp
    : amount > 0 && (kind === 'heal' ? currentHp < maximumHp : canHit)
  const label = kind === 'typedDamage' ? 'Apply typed damage'
    : kind === 'damage' ? 'Apply damage' : kind === 'heal' ? 'Heal' : 'Set temporary HP'
  return <div className="combat-health">
    <div role="status" aria-label="Hit points">
      <b>{currentHp} / {maximumHp} HP</b><span>{temporaryHp} temp</span>
    </div>
    <progress aria-label="Current HP" value={currentHp} max={maximumHp} />
    {turn.downStatus && <>
      <small className="down">{downLabels[turn.downStatus]} · DM decides the outcome. Track death saves manually.</small>
      {active && <div className="down-choices" role="group" aria-label="Zero HP outcome">
        {(['pending', 'unconscious', 'defeated'] as const).map(status =>
          <button key={status} type="button" aria-pressed={turn.downStatus === status}
            disabled={locked || turn.downStatus === status}
            onClick={() => send({ kind: 'adjudicate', combatantId, status })}>
            {status === 'pending' ? 'Pending' : downLabels[status]}
          </button>)}
      </div>}
    </>}
    {active && <form aria-label={'Hit points for ' + name} onSubmit={e => {
      e.preventDefault()
      if (!valid || locked) return
      if (kind === 'typedDamage') {
        send({ kind, combatantId, parts: parts.map(p => ({ damageType: p.damageType, amount: Number(p.input) })) })
      } else send({ kind, combatantId, amount })
    }}>
      <select aria-label="HP adjustment" value={kind} disabled={locked} onChange={e => {
        const next = e.target.value
        if (next === 'typedDamage' || next === 'damage' || next === 'heal' || next === 'setTemporaryHp') {
          setKind(next)
          setParts([blankPart()])
          setInput('')
        }
      }}>
        <option value="damage">Final damage</option>
        <option value="typedDamage">Typed damage</option>
        <option value="heal">Healing</option>
        <option value="setTemporaryHp">Temp HP</option>
      </select>
      {kind === 'typedDamage' ? <>
        <button type="button" className="add-part" disabled={locked || parts.length >= 32}
          onClick={() => setParts([...parts, blankPart()])}>+ Add part</button>
        {parts.map((part, i) => <div className="damage-part" key={i}>
          <select aria-label={'Damage type ' + (i + 1)} value={part.damageType} disabled={locked}
            onChange={e => update(i, { damageType: damageTypes[e.target.selectedIndex] })}>
            {damageTypes.map(type => <option key={type} value={type}>{type}</option>)}
          </select>
          <input type="number" placeholder="Amount" min={1} max={99999} step={1} disabled={locked}
            aria-label={'Damage amount ' + (i + 1)} value={part.input} onChange={e => update(i, { input: e.target.value })} />
          <button type="button" disabled={locked || parts.length === 1} aria-label={'Remove part ' + (i + 1)}
            onClick={() => setParts(parts.filter((_, n) => n !== i))}>×</button>
        </div>)}
        <small>Enter one hit before defenses. Matching types combine before rounding.</small>
      </> : <>
        <input aria-label="HP amount" placeholder="Amount" type="number" min={kind === 'setTemporaryHp' ? 0 : 1}
          max={99999} step={1} disabled={locked} value={input} onChange={e => setInput(e.target.value)} />
        <small>{kind === 'damage' ? 'Enter final damage after resistances. Temp HP absorbs it first.'
          : kind === 'heal' ? 'Healing stops at maximum HP.' : 'Replaces temporary HP. Enter 0 to clear.'}</small>
      </>}
      <button disabled={locked || !valid} type="submit">{label}</button>
    </form>}
  </div>
}
