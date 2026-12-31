import { useState } from 'react'
import type { CombatCommand, CombatTurn } from '../../../../../shared/protocol'

type Adjustment = Extract<CombatCommand, { amount: number }>['kind']

export function Health({ turn, name, active, locked, send }: {
  turn: CombatTurn
  name: string
  active: boolean
  locked: boolean
  send: (command: CombatCommand) => void
}) {
  const { currentHp, maximumHp, temporaryHp, combatantId } = turn
  const [kind, setKind] = useState<Adjustment>('damage')
  const [input, setInput] = useState('')
  const amount = /^\d{1,5}$/.test(input) ? Number(input) : NaN
  const valid = kind === 'setTemporaryHp' ? amount >= 0 && amount !== temporaryHp
    : amount > 0 && (kind === 'heal' ? currentHp < maximumHp : currentHp + temporaryHp > 0)
  const label = kind === 'damage' ? 'Apply damage' : kind === 'heal' ? 'Heal' : 'Set temporary HP'
  return <div className="combat-health">
    <div role="status" aria-label="Hit points">
      <b>{currentHp} / {maximumHp} HP</b><span>{temporaryHp} temp</span>
    </div>
    <progress aria-label="Current HP" value={currentHp} max={maximumHp} />
    {currentHp === 0 && <small className="down">Down · DM decides the outcome. Turn order is unchanged.</small>}
    {active && <form aria-label={'Hit points for ' + name} onSubmit={e => {
      e.preventDefault()
      if (valid && !locked) send({ kind, combatantId, amount })
    }}>
      <select aria-label="HP adjustment" value={kind} disabled={locked} onChange={e => {
        const next = e.target.value
        if (next === 'damage' || next === 'heal' || next === 'setTemporaryHp') {
          setKind(next)
          setInput('')
        }
      }}>
        <option value="damage">Damage</option>
        <option value="heal">Healing</option>
        <option value="setTemporaryHp">Temp HP</option>
      </select>
      <input aria-label="HP amount" placeholder="Amount" type="number" min={kind === 'setTemporaryHp' ? 0 : 1}
        max={99999} step={1} disabled={locked} value={input} onChange={e => setInput(e.target.value)} />
      <small>{kind === 'damage' ? 'Enter final damage after resistances. Temp HP absorbs it first.'
        : kind === 'heal' ? 'Healing stops at maximum HP.' : 'Replaces temporary HP. Enter 0 to clear.'}</small>
      <button disabled={locked || !valid} type="submit">{label}</button>
    </form>}
  </div>
}
