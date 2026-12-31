import { useEffect, useRef, useState } from 'react'
import type { ActiveCondition, CombatCommand, CombatView, ConditionBoundary, ConditionKind } from '../../../../../shared/protocol'
import { boundaries, expiry, kinds, labels, stopsMovement, timing, validNote } from './conditions'

type Props = {
  view: CombatView
  target: string
  name: (id: string) => string
  locked: boolean
  send: (command: CombatCommand) => void
}

function Editor({ view, target, name, locked, send, editing, close }: Props & {
  editing: ActiveCondition | null; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const initial = editing?.effect
  const [kind, setKind] = useState<ConditionKind>(initial?.kind ?? 'prone')
  const [source, setSource] = useState(initial ? initial.sourceId ?? '' : view.current ?? '')
  const [linked, setLinked] = useState(!!initial?.concentrationId)
  const [boundary, setBoundary] = useState<ConditionBoundary | ''>(initial?.duration?.boundary ?? '')
  const [count, setCount] = useState(String(initial?.duration?.remaining ?? 1))
  const [note, setNote] = useState(initial?.note ?? '')
  useEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => node?.close()
  }, [])
  const root = kind === 'concentrating'
  const sourceId = root ? target : source || null
  const focus = view.conditions.find(c => c.effect.targetId === sourceId && c.effect.kind === 'concentrating')
  const concentrationId = !root && focus && linked ? focus.id : null
  const replacing = !editing && root && focus
  const duration = boundary ? { boundary, remaining: Number(count) } : null
  const duplicate = view.conditions.some(({ id, effect: e }) => id !== editing?.id && !root
    && e.targetId === target && e.sourceId === sourceId && e.kind === kind && (kind !== 'custom' || note.trim() === e.note.trim()))
  const valid = !duplicate && validNote(note) && (kind !== 'custom' || !!note.trim())
    && (!boundary || (/^[1-9]\d{0,2}$/.test(count) && (sourceId || !boundary.startsWith('source'))))
  const changed = !initial || initial.note !== note || initial.duration?.boundary !== duration?.boundary
    || initial.duration?.remaining !== duration?.remaining
  return <dialog ref={dialog} className="effect-dialog" aria-labelledby="condition-title" onCancel={close}>
    <form onSubmit={e => {
      e.preventDefault()
      if (!valid || !changed || locked) return
      close()
      send(editing ? { kind: 'editCondition', conditionId: editing.id, duration, note }
        : { kind: 'applyCondition', effect: { kind, targetId: target, sourceId, concentrationId, duration, note } })
    }}>
      <div className="eyebrow">{name(target)}</div>
      <h2 id="condition-title">{editing ? 'Edit condition #' + editing.id : 'Add condition'}</h2>
      <label>Condition<select disabled={!!editing} value={kind} onChange={e => {
        setKind(kinds[e.target.selectedIndex])
        setLinked(false)
        if (!source && boundary.startsWith('source')) setBoundary('')
      }}>{kinds.map(k => <option key={k} value={k}>{labels[k]}</option>)}</select></label>
      {root ? <small>{replacing ? 'Replacing concentration ends all effects linked to #' + focus.id + '.' :
        'Link other effects by choosing this creature as their source.'}</small> : <>
        <label>Source<select value={source} disabled={!!editing} onChange={e => {
          setSource(e.target.value)
          setLinked(false)
          if (!e.target.value && boundary.startsWith('source')) setBoundary('')
        }}>
          <option value="">No source</option>
          {view.combatants.map(c => <option key={c.id} value={c.id}>{name(c.id)}</option>)}
        </select></label>
        {focus && <label className="link-effect"><input type="checkbox" checked={linked} disabled={!!editing}
          onChange={e => setLinked(e.target.checked)} />Link to concentration #{focus.id}</label>}
      </>}
      <label>Expires<select value={boundary} onChange={e => setBoundary(timing.find(b => b === e.target.value) ?? '')}>
        <option value="">Until removed</option>
        {timing.map(b => <option key={b} value={b} disabled={!sourceId && b.startsWith('source')}>{boundaries[b]}</option>)}
      </select></label>
      {boundary && <label>Occurrences left<input type="number" min="1" max="999" value={count} onChange={e => setCount(e.target.value)} /></label>}
      <label>DM note{kind === 'custom' ? ' (required)' : ''}<input value={note} onChange={e => setNote(e.target.value)} /></label>
      {!validNote(note) && <small role="alert">Use one line of up to 120 UTF-8 bytes.</small>}
      {duplicate && <small role="alert">Already active from this source. Edit the existing condition.</small>}
      <small>{stopsMovement(kind) ? 'Walking and flight are blocked while active.' : root ? 'The DM decides concentration checks.' : 'Reminder only. The DM resolves its effects.'}</small>
      <div className="walk-actions">
        <button type="button" onClick={close}>Cancel</button>
        <button className="gold" disabled={locked || !valid || !changed}>{replacing ? 'Replace concentration' : 'Save condition'}</button>
      </div>
    </form>
  </dialog>
}

export function Conditions(props: Props) {
  const { view, target, name, locked, send } = props
  const [editing, setEditing] = useState<ActiveCondition | null | undefined>()
  const rows = view.conditions.filter(c => c.effect.targetId === target)
  const active = view.phase === 'active'
  return <section className="condition-list" aria-label="Conditions">
    <div className="eyebrow">Conditions · {rows.length}</div>
    {rows.map(({ id, effect: e }) => {
      const root = e.kind === 'concentrating'
      const linked = view.conditions.filter(c => c.effect.concentrationId === id)
      return <article key={id}>
        <strong>#{id} · {labels[e.kind]}</strong>
        {e.note && <p>{e.note}</p>}
        <small>{expiry(e.duration)}</small>
        {!root && e.sourceId && <small>From {name(e.sourceId)}{e.concentrationId && ' · Linked to #' + e.concentrationId}</small>}
        {root && <small>{linked.length} linked · DM decides checks</small>}
        {stopsMovement(e.kind) && <small>Walking and flight blocked</small>}
        {active && <div className="walk-actions">
          <button disabled={locked} onClick={() => setEditing({ id, effect: e })}>Edit</button>
          <button disabled={locked} onClick={() => {
            if (!linked.length || window.confirm('End concentration and remove ' + linked.length + ' linked effects?'))
              send({ kind: 'removeCondition', conditionId: id })
          }}>{root ? 'End concentration' : 'Remove'}</button>
        </div>}
      </article>
    })}
    {active && <button disabled={locked} onClick={() => setEditing(null)}>Add condition</button>}
    {editing !== undefined && <Editor {...props} editing={editing} close={() => setEditing(undefined)} />}
  </section>
}
