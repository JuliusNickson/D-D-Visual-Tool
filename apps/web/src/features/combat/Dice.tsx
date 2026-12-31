import { useState } from 'react'
import type { CombatCommand, CombatTurn, DamageKind } from '../../../../../shared/protocol'
import { damageTypes, dice } from '../profiles/profile'
import { diceName } from './history'

/** Asks the server to roll. The result shown here is always the server's. */
export function Dice({ turn, name, revision, locked, result, send }: {
  turn: CombatTurn
  name: string
  revision: number
  locked: boolean
  result: string
  send: (command: CombatCommand) => void
}) {
  const { combatantId, currentHp, temporaryHp } = turn
  const [count, setCount] = useState('1')
  const [sides, setSides] = useState(20)
  const [bonus, setBonus] = useState('0')
  const [damageType, setDamageType] = useState<DamageKind>('slashing')
  // Keep the dice between rolls, but choose the damage target again after every change.
  const now = combatantId + ':' + revision
  const [armed, setArmed] = useState('')
  const canHit = currentHp + temporaryHp > 0
  const damaging = armed === now && canHit
  const diceCount = /^\d{1,3}$/.test(count) ? Number(count) : 0
  const added = /^[+-]?\d{1,3}$/.test(bonus) ? Number(bonus) : NaN
  const valid = diceCount >= 1 && diceCount <= 100 && Math.abs(added) <= 100
  return <div className="combat-health combat-dice">
    <form aria-label="Roll dice" onSubmit={e => {
      e.preventDefault()
      if (!valid || locked) return
      send({ kind: 'roll', diceCount, dieSides: sides, bonus: added, ...(damaging && { target: { combatantId, damageType } }) })
    }}>
      <div className="dice-row">
        <label>Dice<input type="number" min={1} max={100} step={1} disabled={locked} value={count} onChange={e => setCount(e.target.value)} /></label>
        <label>Sides<select disabled={locked} value={sides} onChange={e => setSides(Number(e.target.value))}>
          {dice.map(n => <option key={n} value={n}>d{n}</option>)}</select></label>
        <label>Bonus<input type="number" min={-100} max={100} step={1} disabled={locked} value={bonus} onChange={e => setBonus(e.target.value)} /></label>
      </div>
      <label className="dice-target"><input type="checkbox" disabled={locked || !canHit} checked={damaging}
        onChange={e => setArmed(e.target.checked ? now : '')} />Apply as damage to {name}</label>
      {damaging && <select aria-label="Rolled damage type" disabled={locked} value={damageType}
        onChange={e => setDamageType(damageTypes[e.target.selectedIndex])}>
        {damageTypes.map(type => <option key={type} value={type}>{type}</option>)}
      </select>}
      <button type="submit" disabled={locked || !valid}>
        {!valid ? 'Roll' : 'Roll ' + diceName(diceCount, sides, added) + (damaging ? ' ' + damageType + ' damage' : '')}
      </button>
    </form>
    <p role="status" aria-label="Roll result">{result}</p>
  </div>
}
