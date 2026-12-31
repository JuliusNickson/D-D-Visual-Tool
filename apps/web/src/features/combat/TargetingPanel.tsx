import type { CombatView, MapCell } from '../../../../../shared/protocol'
import { LibraryFailure } from '../../services/localEditor'
import { coverText, shapes } from './targeting'
import type { Targeting } from './useTargeting'

const directions = ['South', 'Southeast', 'East', 'Northeast', 'North', 'Northwest', 'West', 'Southwest']
const sizes = Array.from({ length: 40 }, (_, i) => 5 * (i + 1))

export function TargetingPanel({ aim, view, names, position, cursor, locked, refresh }: {
  aim: Targeting; view: CombatView; names: string[]; position: (at: MapCell) => string
  cursor: MapCell | null; locked: boolean; refresh: () => void
}) {
  const { tool, change, result, error, targets } = aim
  if (!tool) return null
  const ruler = tool.shape === 'creature'
  const stale = error instanceof LibraryFailure && error.status === 412
  const roster = view.combatants.map((c, i) => <option key={c.id} value={c.id}>{names[i]}</option>)
  return <section className="targeting" aria-label="Targeting">
    <fieldset disabled={locked}>
      <label>From<select value={tool.actor} onChange={e => {
        const c = view.combatants[e.target.selectedIndex]
        change({ actor: c.id, origin: c.position, ability: undefined })
      }}>{roster}</select></label>
      <label>Ability<select value={tool.ability ?? ''} onChange={e => change({
        ability: e.target.value === '' ? undefined : Number(e.target.value),
      })}>
        <option value="">Measure only</option>
        {aim.abilities.map((a, i) => <option key={i} value={i}>{a.name} · {a.rangeFt} ft</option>)}
      </select></label>
      <label>Template<select value={tool.shape} onChange={e => change({ shape: shapes[e.target.selectedIndex] })}>
        {shapes.map(s => <option key={s} value={s}>{s === 'creature' ? 'Ruler' : s[0].toUpperCase() + s.slice(1)}</option>)}
      </select></label>
      {ruler ? <label>To<select value={tool.target} onChange={e => change({ target: e.target.value })}>{roster}</select></label>
        : <label>{tool.shape === 'sphere' ? 'Radius' : tool.shape === 'cube' ? 'Side' : 'Length'}
          <select value={tool.feet} onChange={e => change({ feet: Number(e.target.value) })}>
            {sizes.map(n => <option key={n} value={n}>{n} ft</option>)}
          </select></label>}
      {aim.directional && <div className="bearing">
        <button aria-label="Rotate clockwise" onClick={() => aim.rotate(-1)}>↻</button>
        <b>{directions[tool.facing]}</b>
        <button aria-label="Rotate counterclockwise" onClick={() => aim.rotate(1)}>↺</button>
      </div>}
    </fieldset>
    <small>{ruler ? 'Pick a creature on the map or choose To.' : 'Pick an origin on the map · ' + position(tool.origin)}
      {aim.directional && ' · F / Shift+F rotate 45°'}{cursor && ' · Cursor ' + position(cursor)}</small>
    {error ? <div role="alert">{stale ? 'Combat changed. Refresh before aiming again.' : error.message}
      <button disabled={locked} onClick={stale ? refresh : aim.retry}>{stale ? 'Refresh fight' : 'Retry preview'}</button>
    </div> : <div role="status" aria-label="Measurement">
      {result ? <>
        <strong>{result.distanceFt} ft</strong> {ruler ? 'to creature' : 'to origin'} · {coverText[result.cover]}
        {result.inRange !== null && <b>{result.inRange ? 'In range' : 'Out of range'}</b>}
        <span>{result.cells.length} {result.cells.length === 1 ? 'cell' : 'cells'} · {targets.length} selected</span>
      </> : locked ? 'Preview paused' : 'Measuring…'}
    </div>}
  </section>
}

export function TargetList({ aim, view, names, inspect }: {
  aim: Targeting; view: CombatView; names: string[]; inspect: (id: string) => void
}) {
  const { tool, result, targets } = aim
  if (!tool || !result) return null
  return <section className="targeting target-list" aria-label="Suggested targets">
    <small>Check targets to override suggestions. Distances are from the actor. Cover is suggested from the {tool.shape === 'creature' ? 'actor' : 'origin'}.</small>
    <ul aria-label="Target list">
      {view.combatants.map((c, i) => {
        const t = result.targets.find(v => v.combatantId === c.id)
        const checked = targets.includes(c)
        return <li key={c.id}>
          <label><input type="checkbox" checked={checked} onChange={e => aim.edit(c.id, e.target.checked)} />
            <span><b>{names[i]}</b><small>{t ? t.distanceFt + ' ft · ' + coverText[t.cover] : checked ? 'Added by DM' : 'Outside suggestion'}</small></span>
          </label>
          <button disabled={!checked} aria-label={(view.phase === 'active' ? 'Review HP for ' : 'Inspect ') + names[i]} onClick={() => inspect(c.id)}>
            {view.phase === 'active' ? 'Review HP' : 'Inspect'}
          </button>
        </li>
      })}
    </ul>
    <small>Diamonds mark selected creatures. Review one at a time. A preview spends nothing.</small>
  </section>
}
