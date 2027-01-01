import { useMemo, useState } from 'react'
import type { CombatCommand, CombatView, MapCell } from '../../../../../shared/protocol'
import { coord } from '../maps/geometry'
import { damageTypes } from '../profiles/profile'
import { consequences, damageAdvice, landingOptions, presets, type Fixture, type Preview } from './destruction'
import { MAX_HP, type Names } from './history'
import { MAX_COLLAPSED } from './terrain'

type Actions = { view: CombatView; names: Names; locked: boolean; send: (command: CombatCommand) => void }
const saves = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma']
const valid = (s: string, min = 1) => /^\d+$/.test(s) && Number(s) >= min && Number(s) <= MAX_HP

function ObjectEditor({ view, names, locked, send, item }: Actions & { item: Fixture }) {
  const objectId = item.id
  const hp = view.terrain.objectHp.find(o => o.objectId === objectId)
  const [current, setCurrent] = useState(String(hp?.currentHp ?? ''))
  const [maximum, setMaximum] = useState(String(hp?.maximumHp ?? ''))
  const [amount, setAmount] = useState('')
  const [type, setType] = useState('')
  const [save, setSave] = useState('')
  const blocked = damageAdvice(type, save)
  const changed = Number(current) !== hp?.currentHp || Number(maximum) !== hp?.maximumHp
  const link = view.terrain.breakTriggers?.find(t => t.objectId === objectId)
  const risk = link && consequences(view, link.cells)
  const impact = link && risk ? 'This will also drop ' + link.cells.length + ' square(s), affecting ' +
    risk.objects.length + ' other object(s) and ' + risk.creatures.length + ' creature(s).' : ''
  const confirmBreak = () => window.confirm('Permanently break ' + names.object(objectId) + ' in this fight? ' + impact)
  return <>
    {link && risk && <details open>
      <summary>Linked floor · {link.cells.length} square(s)</summary>
      <p>{impact}</p>
      <small>{link.cells.map(names.place).join(', ')}</small>
      <p>At risk · {[...risk.creatures.map(c => names.creature(c.id)), ...risk.objects.map(o => names.object(o.id))].join(', ') || 'None'}</p>
      <button disabled={locked} onClick={() => send({ kind: 'setBreakTrigger', objectId, cells: [] })}>Unlink floor</button>
    </details>}
    <div role="status" aria-label="Object state">
      <strong>{hp ? hp.currentHp + ' / ' + hp.maximumHp + ' HP' : 'HP unassigned'}</strong>
      <button disabled={locked} onClick={() => {
        if (confirmBreak()) send({ kind: 'breakObject', objectId })
      }}>Break object</button>
    </div>
    <fieldset disabled={locked}>
      <label className="terrain-wide">HP preset<select value="" onChange={e => {
        const preset = presets[Number(e.target.value)]
        if (e.target.value && preset) { setCurrent(String(preset[1])); setMaximum(String(preset[1])) }
      }}>
        <option value="" disabled>Fill both values…</option>
        {presets.map(([label, n], i) => <option key={label} value={i}>{label} · {n} HP</option>)}
      </select></label>
      <label>Object HP<input type="number" min={1} max={MAX_HP} value={current} onChange={e => setCurrent(e.target.value)} /></label>
      <label>Object maximum<input type="number" min={1} max={MAX_HP} value={maximum} onChange={e => setMaximum(e.target.value)} /></label>
      <button disabled={!changed || !valid(current) || !valid(maximum) || Number(current) > Number(maximum)}
        onClick={() => send({ kind: 'setObjectHp', objectId, currentHp: Number(current), maximumHp: Number(maximum) })}>Set object HP</button>
    </fieldset>
    {hp && <>
      <fieldset disabled={locked}>
        <label>Damage type<select value={type} onChange={e => setType(e.target.value)}>
          <option value="">Final damage</option>
          {damageTypes.map(t => <option key={t}>{t}</option>)}
        </select></label>
        <label>Object save<select value={save} onChange={e => setSave(e.target.value)}>
          <option value="">None</option>
          {saves.map(s => <option key={s}>{s}</option>)}
        </select></label>
        <label>Object damage<input type="number" min={1} max={MAX_HP} value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <button disabled={!!blocked || !valid(amount)} onClick={() => {
          if (Number(amount) < hp.currentHp || confirmBreak()) send({ kind: 'damageObject', objectId, amount: Number(amount) })
        }}>Damage object</button>
      </fieldset>
      <small aria-live="polite">{blocked || (save ? 'The object fails this save. Enter final damage.' : 'Only the final damage amount is logged.')}</small>
    </>}
  </>
}

function Landing({ view, names, locked, send, id }: Actions & { id: string }) {
  const options = useMemo(() => landingOptions(view, id), [view, id])
  const [square, setSquare] = useState('')
  const [damage, setDamage] = useState('0')
  const destination = options.find(c => coord(c) === square)
  const creature = view.combatants.find(c => c.id === id)
  if (!creature) return null
  return <fieldset disabled={locked} aria-label={'Land ' + names.creature(id)}>
    <b>{names.creature(id)} · {names.place(creature.position)}</b>
    <label className="terrain-wide">Landing square<select value={square} onChange={e => setSquare(e.target.value)}>
      <option value="">{options.length ? 'Choose a clear space' : 'No clear space'}</option>
      {options.map(c => <option key={coord(c)} value={coord(c)}>{names.place(c)}</option>)}
    </select></label>
    <label>Fall damage<input type="number" min={0} max={MAX_HP} value={damage} onChange={e => setDamage(e.target.value)} /></label>
    <button disabled={!destination || !valid(damage, 0)} onClick={() => {
      if (!destination) return
      const { x, y, z } = destination
      send({ kind: 'landCreature', combatantId: id, destination: { x, y, z }, damage: Number(damage) })
    }}>Land creature</button>
  </fieldset>
}

type CollapseProps = Actions & { preview: Preview; pick: (c: MapCell) => void; cancel: () => void }

function Collapse({ view, preview, names, locked, send, pick, cancel }: CollapseProps) {
  const { cells, problem, support } = preview
  const { objects, creatures } = consequences(view, cells)
  const other = (view.terrain.breakTriggers ?? []).filter(t => t.objectId !== support)
  const reserved = new Set(other.flatMap(t => t.cells.map(coord)))
  const left = Math.min(MAX_COLLAPSED - view.terrain.collapsed.length, support ? 64 : MAX_COLLAPSED) - reserved.size
  const overlap = cells.some(c => reserved.has(coord(c)))
  const threatens = objects.some(o => o.id === support || other.some(t => t.objectId === o.id))
  return <>
    {support && <small>Link to {names.object(support)}. The floor stays until this object breaks.</small>}
    <strong>Collapse preview · {cells.length} of {left} available squares</strong>
    <small>Click squares on the map or use arrows and Enter to toggle them. Brackets change floors. Escape cancels.</small>
    <fieldset disabled={locked}>
      <label className="terrain-wide">Toggle floor square<select value="" onChange={e => {
        const at = view.document.mapData.surfaces.find(c => coord(c) === e.target.value)
        if (at) pick(at)
      }}>
        <option value="" disabled>Choose square…</option>
        {view.document.mapData.surfaces.map(c => <option key={coord(c)} value={coord(c)}>{names.place(c)}</option>)}
      </select></label>
      <button onClick={cancel}>Cancel collapse</button>
    </fieldset>
    {problem && <small role="alert">{problem}</small>}
    {cells.length > 0 && <>
      <ul aria-label="Squares to collapse">{cells.map(c => <li key={coord(c)}>
        <button disabled={locked} onClick={() => pick(c)}>Remove {names.place(c)}</button>
      </li>)}</ul>
      <div role="status" aria-label="Collapse effects">
        <b>Will lose support</b>{creatures.map(c => names.creature(c.id)).join(', ') || 'None'}
        <b>Objects lost</b>{objects.map(o => names.object(o.id)).join(', ') || 'None'}
      </div>
      {overlap && <small role="alert">Unlink these squares from the other support first.</small>}
      {threatens && <small role="alert">A collapse cannot drop a linked support.</small>}
      {cells.length > left && <small role="alert">Remove squares to stay within the available limit.</small>}
      <button className="terrain-danger" disabled={locked || overlap || threatens || cells.length > left} onClick={() => {
        if (support) {
          send({ kind: 'setBreakTrigger', objectId: support, cells })
          return
        }
        if (window.confirm('Permanently remove ' + cells.length + ' floor square(s) and ' + objects.length +
          ' object(s)? ' + creatures.length + ' creature(s) will need a landing.'))
          send({ kind: 'collapseFloor', cells })
      }}>{support ? 'Save collapse link' : 'Confirm collapse'}</button>
    </>}
  </>
}

export function TerrainPanel({ items, selected, choose, open, toggle, preview, begin, pick, cancel, targeting, ...actions }: Actions & {
  items: Fixture[]; selected?: Fixture; choose: (id: string) => void; open: boolean; toggle: () => void
  preview: Preview | null; begin: (support?: string) => void; pick: (c: MapCell) => void; cancel: () => void; targeting: boolean
}) {
  const { view, names, locked } = actions
  const { unsupported, collapsed, breakTriggers = [] } = view.terrain
  const linked = breakTriggers.some(t => t.objectId === selected?.id)
  const lost = [...view.terrain.brokenEdges, ...view.terrain.brokenProps, ...view.document.mapData.edges.filter(e => e.state === 'broken')]
  return <>
    {!!unsupported.length && <section className="targeting terrain-panel falls" aria-label="Pending falls">
      <strong>Pending falls · {unsupported.length}</strong>
      <small>Choose a clear space on any floor and final damage. Walking and flight resume after landing.</small>
      {unsupported.map(id => <Landing key={id + view.revision} {...actions} id={id} />)}
    </section>}
    <section className="terrain-tools" aria-label="Terrain">
      <button aria-label={'Terrain & destruction'} aria-expanded={open} onClick={toggle}>Terrain & destruction</button>
      {open && <div className="targeting terrain-panel">
        {view.phase !== 'active' && <small>Terrain changes require active combat.</small>}
        {preview ? <Collapse {...actions} preview={preview} pick={pick} cancel={cancel} /> : <>
          <fieldset>
            <label className="terrain-wide">Terrain object<select disabled={!items.length} value={selected?.id ?? ''} onChange={e => choose(e.target.value)}>
              {!items.length && <option value="">No standing objects</option>}
              {items.map(item => <option key={item.id} value={item.id}>{names.object(item.id)}{breakTriggers.some(t => t.objectId === item.id) ? ' · Linked' : ''}</option>)}
            </select></label>
            <button disabled={locked || targeting || collapsed.length >= MAX_COLLAPSED} onClick={() => begin()}>Preview collapse</button>
            {selected && <button disabled={locked || targeting || (!linked && breakTriggers.length >= 8) || collapsed.length >= MAX_COLLAPSED}
              onClick={() => begin(selected.id)}>{linked ? 'Edit collapse link' : 'Link floor to object'}</button>}
          </fieldset>
          {targeting && <small>Close targeting to select floor squares.</small>}
          {selected && <ObjectEditor key={selected.id + view.revision} {...actions} item={selected} />}
        </>}
        {(lost.length > 0 || collapsed.length > 0) && <details>
          <summary>Broken or fallen objects · {lost.length} · Lost squares · {collapsed.length}</summary>
          <ul>{lost.map(item => <li key={item.id}>{names.object(item.id)}</li>)}
            {collapsed.map(c => <li key={coord(c)}>Gap · {names.place(c)}</li>)}</ul>
        </details>}
      </div>}
    </section>
  </>
}
