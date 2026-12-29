import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import type { MapCell, MapTemplate, SavedTemplate } from '../../../../../shared/protocol'
import { BattlefieldView } from '../../engine/Battlefield'
import { templateScene } from '../../engine/templateScene'
import { FloorGrid } from './FloorGrid'
import { Palette, Inspector } from './PieceTools'
import {
  anchor, coord, directions, edgeAt, facingOf, footprint, isPiece, itemsAt, kindOf, pieceAt,
  place, removeItem, reposition, spin, type Brush, type Facing, type Item,
} from './geometry'
import { history, edit, undo, redo, plan, inside, type Change, type Point } from './floors'
import { LibraryFailure, type Api } from './library'
import type { Draft } from './drafts'
import { rememberEncounter } from './encounter'
import { download } from './portable'
import { useRecovery } from './useRecovery'
import MapPreview from './MapPreview'

type Props = {
  initial: MapTemplate
  saved?: SavedTemplate
  restored?: Draft
  api?: Api | null
  open: (map: SavedTemplate) => void
}

function cellCount(change: Change) {
  return change.cells.length === 1 ? '1 cell' : change.cells.length + ' cells'
}

export function Editor({ initial, saved, restored, api, open }: Props) {
  const navigate = useNavigate()
  const [h, setHistory] = useState(() => history(initial))
  const doc = h.current
  const map = doc.mapData
  const [tool, setTool] = useState<Brush>('Paint')
  const [level, setLevel] = useState(0)
  const [showLower, setShowLower] = useState(true)
  const [facing, setFacing] = useState<Facing>(0)
  const [label, setLabel] = useState('Entry')
  const [selection, setSelection] = useState<{ cell: MapCell; id: string; facing: Facing } | null>(null)
  const choices = useMemo(() => selection ? itemsAt(map, selection.cell, selection.facing) : [], [map, selection])
  const selected = choices.find(i => i.id === selection?.id)
  const [drawer, setDrawer] = useState<'pieces' | 'inspector' | null>(null)
  const [cursor, setCursor] = useState<Point>({ x: 0, y: 0 })
  // Keep the rejected target stable while the pointer travels to Replace or Go to.
  const pinned = useRef(false)
  function move(p: Point, edge?: Facing, hover = false) {
    if (hover && pinned.current) return
    pinned.current = false
    if (isPiece(tool)) setNotice('')
    if (edge !== undefined && (tool === 'Wall' || tool === 'Door' || tool === 'Select')) setFacing(edge)
    setCursor(current => current.x === p.x && current.y === p.y ? current : p)
  }
  const [preview, setPreview] = useState<Change | null>(null)
  const [fileError, setFileError] = useState('')
  const [notice, setNotice] = useState('')
  const [review, setReview] = useState(false)
  const [mode, setMode] = useState<'edit' | 'copy' | 'delete'>('edit')
  const [entry, setEntry] = useState('')
  const grid = useRef<HTMLDivElement>(null)
  const naming = useRef(false)
  const base = useMemo(() => saved ? { id: saved.id, revision: saved.revision } : restored?.base ?? null, [saved, restored])
  const dirty = useMemo(() => !saved || JSON.stringify(saved.document) !== JSON.stringify(doc), [saved, doc])
  const recovery = useRecovery(doc, dirty, base, restored)
  const scene = useMemo(() => templateScene(doc, level), [doc, level])
  const validation = !map.surfaces.length ? 'Paint a floor before saving.' : !doc.name.trim() ? 'Name the map to save.' : ''
  const check = useQuery({
    queryKey: ['draft-base', restored?.id], enabled: !!(api && restored && base),
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
    queryFn: async () => api && base ? api.open(base.id) : null,
  })
  const conflict = !!restored && ((check.data && check.data.revision !== base?.revision) ||
    (check.error instanceof LibraryFailure && check.error.status === 404))
  const write = useMutation({
    retry: false, networkMode: 'always',
    mutationFn: async (action: 'edit' | 'copy' | 'delete' | 'reload') => {
      if (!api) throw new Error('Connect to the library to save.')
      if (action === 'reload' && base) return api.open(base.id)
      if (action === 'delete' && saved) {
        await api.remove(saved)
        return null
      }
      const document = { ...doc, name: (action === 'copy' ? entry : doc.name).trim() }
      return action === 'copy' || !base ? api.create(document) : api.update(base, document)
    },
    // The mutation can finish after the user navigates away. Clean up this
    // session even when the component's navigation callback no longer runs.
    onSuccess: () => recovery.discard().catch(() => {
      setNotice('Could not clear the local recovery copy.')
    }),
  })
  const capture = useMutation({
    retry: false, networkMode: 'always',
    mutationFn: async () => {
      if (!saved || dirty || !api) throw new Error('Save your changes first.')
      return api.capture(saved)
    },
    onSuccess: result => rememberEncounter(result.id),
  })
  const busy = write.isPending || capture.isPending
  const locked = busy || mode !== 'edit' || !!preview
  const canSave = !!api && !locked && dirty && !validation && !conflict && !check.isFetching
  function change(next: typeof mode) {
    capture.reset()
    write.reset()
    setMode(next)
    setEntry(next === 'copy' ? (doc.name !== saved?.document.name ? doc.name : doc.name.slice(0, 115) + ' copy') : '')
  }
  function submit(action: typeof mode | 'reload') {
    if (busy || (action === 'edit' && !canSave)) return
    if (action === 'reload' && dirty && !window.confirm('Discard your unsaved changes and reload?')) return
    setNotice('')
    write.mutate(action, { onSuccess: result => {
      if (!result) { navigate('/maps', { replace: true }); return }
      change('edit')
      setPreview(null)
      setHistory(action === 'reload' || action === 'copy' ? history(result.document) :
        { ...h, current: result.document })
      open(result)
    } })
  }

  function commit(change: Change) {
    setHistory(edit(h, change.next))
    setPreview(null)
    setNotice((change.erase ? 'Erased ' : 'Painted ') + cellCount(change) + '.')
  }
  function choose(next: Brush) {
    pinned.current = false
    setTool(next)
    setReview(false)
    setSelection(null)
    setDrawer(null)
    setNotice('')
  }
  function switchLevel(z: number) {
    if (locked || z < -4 || z > 8) return
    pinned.current = false
    setLevel(z)
    if (tool === 'Select') setSelection(null)
    setNotice('')
  }
  function select(item: Item, cell = anchor(item), side = facingOf(item)) {
    setSelection({ id: item.id, cell, facing: side })
    setFacing(facingOf(item))
    if ('label' in item) setLabel(item.label)
    setNotice('')
  }
  function update(item: Item) {
    pinned.current = false
    const result = place(doc, item)
    if (result.error) {
      pinned.current = isPiece(tool)
      setNotice(result.error.message)
      return
    }
    setHistory(edit(h, result.next))
    if (selected) {
      setTool('Select')
      select(item)
    }
    setNotice(kindOf(item) + ' at (' + coord(anchor(item)) + ').')
  }
  function rotate() {
    if (locked) return
    pinned.current = false
    if (selected && tool === 'Select') update(reposition(selected, anchor(selected), spin(facingOf(selected))))
    else if (isPiece(tool) || tool === 'Select') { setFacing(spin(facing)); setNotice('') }
  }
  function proposal(at: MapCell, angle: Facing, id: string) {
    if (!isPiece(tool)) return
    if (!selected) return pieceAt(tool, at, angle, label, id)
    const next = reposition(selected, at, angle)
    return 'label' in next ? { ...next, label: label.trim() } : next
  }
  const target = { ...cursor, z: level }
  const ghost = proposal(target, facing, 'preview')
  const problem = ghost ? place(doc, ghost).error : null
  const replace = ghost && 'side' in ghost && !selected ? edgeAt(map, ghost) : undefined
  const hint = ghost && 'lower' in ghost ? 'Run (' + coord(footprint(ghost)[1]) + ') → landing (' + coord(ghost.upper) + '). ' : ''
  function apply(points: Point[], edge?: Facing) {
    if (locked || review || tool === 'Pan') return
    const at = { ...points[0], z: level }
    const angle = tool === 'Wall' || tool === 'Door' || tool === 'Select' ? edge ?? facing : facing
    if (tool === 'Select') {
      const item = itemsAt(map, at, angle)[0]
      if (item) { select(item, at, angle); setDrawer('inspector') }
      else { setSelection(null); setNotice('No object here.') }
      return
    }
    if (isPiece(tool)) {
      const item = proposal(at, angle, crypto.randomUUID())
      if (item) update(item)
      return
    }
    const change = plan(doc, points, tool, level)
    if (typeof change === 'string') { setNotice(change); return }
    if (tool === 'Fill' || change.removed.length) {
      setNotice('')
      setPreview(change)
    } else commit(change)
  }
  function step(direction: 'undo' | 'redo') {
    if (locked) return
    if (selected) choose('Select')
    pinned.current = false
    setHistory(direction === 'undo' ? undo : redo)
    setNotice('')
  }

  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]')) return
      if (e.key === 'Escape' && !busy) {
        pinned.current = false
        setPreview(null)
        change('edit')
        if (selected) choose('Select')
        setDrawer(null)
        setNotice('Cancelled.')
        return
      }
      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase()
        if (key === 's' || key === 'z') {
          e.preventDefault()
          if (key === 's') submit('edit')
          else step(e.shiftKey ? 'redo' : 'undo')
        }
        return
      }
      if (locked || review || !grid.current?.contains(document.activeElement)) return
      if (e.key === '[' || e.key === ']') {
        e.preventDefault()
        switchLevel(level + (e.key === '[' ? -1 : 1))
        return
      }
      if (e.key.toLowerCase() === 'f') { e.preventDefault(); rotate(); return }
      if (e.key === 'Enter') {
        if (document.activeElement?.matches('.canvas-wrap')) { e.preventDefault(); apply([cursor]) }
        return
      }
      if (!e.key.startsWith('Arrow')) return
      e.preventDefault()
      const p = {
        x: cursor.x + Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft'),
        y: cursor.y + Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp'),
      }
      if (inside(map, p)) move(p)
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  useEffect(() => {
    if (!dirty || recovery.status === 'Draft saved locally') return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    function follow(event: MouseEvent) {
      if (event.target instanceof Element && event.target.closest('a[href]') &&
        !window.confirm('Local recovery is incomplete. Leave this map anyway?')) {
        event.preventDefault()
      }
    }
    document.addEventListener('click', follow, true)
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('click', follow, true)
    }
  }, [dirty, recovery.status])

  return <div className="floor-editor">
    <section className="library editor-bar" aria-label="Map editor">
      <div className="library-actions">
        <h2>{doc.name || 'Untitled map'}</h2>
        <span className="save-state" role="status">{base ? 'Revision ' + base.revision + ' · ' : ''}
          {busy ? 'Working…' : dirty ? 'Unsaved changes' : 'Saved'}</span>
        {dirty && <span className="draft-state" role="status">{recovery.status}</span>}
      </div>
      <form onSubmit={e => { e.preventDefault(); submit(mode) }}>
        <fieldset disabled={busy || !!preview}>
          {mode === 'edit' ? <>
            <label>Map name<input value={doc.name} maxLength={120} onBlur={() => { naming.current = false }}
              onChange={e => {
                const next = { ...doc, name: e.target.value }
                setHistory(naming.current ? { ...h, current: next, future: [] } : edit(h, next))
                naming.current = true
              }} /></label>
            <button type="button" disabled={!h.past.length} onClick={() => step('undo')}>Undo</button>
            <button type="button" disabled={!h.future.length} onClick={() => step('redo')}>Redo</button>
            <button className="gold" disabled={!canSave}>Save</button>
            {base && <button type="button" disabled={!api || !map.surfaces.length} onClick={() => change('copy')}>{dirty ? 'Save As' : 'Duplicate'}</button>}
            {base && <button type="button" disabled={!api} onClick={() => submit('reload')}>Reload</button>}
            <button type="button" disabled={!!validation} onClick={() => {
              setFileError('')
              try { download(doc) } catch (e) {
                setFileError(e instanceof Error ? e.message : 'Cannot export the map.')
              }
            }}>Export JSON</button>
            {saved && <button type="button" disabled={dirty || !api} onClick={() => {
              if (window.confirm('Create a read-only copy of revision ' + saved.revision +
                '? This replaces the previous local test encounter for all tabs.')) {
                capture.mutate(undefined, { onSuccess: result => navigate('/maps/test/' + result.id) })
              }
            }}>Create test encounter</button>}
            {saved && <button className="danger" type="button" disabled={!api} onClick={() => change('delete')}>Delete</button>}
          </> : <>
            <label>{mode === 'delete' ? 'Type “' + saved?.document.name + '” to delete this map' : 'Copy name'}
              <input required autoFocus maxLength={120} value={entry} onChange={e => setEntry(e.target.value)} />
            </label>
            {mode === 'delete' ? <button className="danger" disabled={entry !== saved?.document.name}>Confirm delete</button>
              : <button className="gold" disabled={!entry.trim() || entry.trim() === saved?.document.name}>Save copy</button>}
            <button type="button" onClick={() => change('edit')}>Cancel</button>
          </>}
        </fieldset>
      </form>
      {conflict && <p role="alert">The original changed or was deleted. Use Save As to keep this draft.</p>}
      {check.error && !conflict && <p role="alert">Could not check the original. The server will check the revision when you save.</p>}
      {capture.error && <p role="alert">{capture.error.message}</p>}
      {fileError && <p role="alert">{fileError}</p>}
      {write.error && <p role="alert">{write.error.message}</p>}
    </section>
    <section className="library editor-bar brush-bar" aria-label="Level and tools">
      <div className="library-actions tools" role="group" aria-label="Floor tools">
        {(['Select', 'Paint', 'Erase', 'Fill', 'Pan'] as const).map(t =>
          <button key={t} disabled={locked} aria-pressed={!review && tool === t} onClick={() => choose(t)}>{t}</button>)}
        <button disabled={locked} aria-pressed={review} onClick={() => { setReview(!review); setDrawer(null) }}>Preview</button>
        {!review && <>
          <button className="drawer-toggle" aria-expanded={drawer === 'pieces'}
            onClick={() => setDrawer(drawer === 'pieces' ? null : 'pieces')}>Pieces</button>
          <button className="drawer-toggle" aria-expanded={drawer === 'inspector'}
            onClick={() => setDrawer(drawer === 'inspector' ? null : 'inspector')}>Inspector</button>
          <div className="level-control">
            <button disabled={locked || level === -4} aria-label="Lower level" onClick={() => switchLevel(level - 1)}>−</button>
            <select aria-label="Active level" value={level} disabled={locked} onChange={e => switchLevel(Number(e.target.value))}>
              {Array.from({ length: 13 }, (_, n) => n - 4).map(z =>
                <option key={z} value={z}>{z === 0 ? 'Ground' : 'Level ' + z} · {z * 5} ft</option>)}
            </select>
            <button disabled={locked || level === 8} aria-label="Raise level" onClick={() => switchLevel(level + 1)}>+</button>
          </div>
          <button disabled={locked} aria-pressed={!showLower} onClick={() => setShowLower(!showLower)}>Active only</button>
        </>}
      </div>
      {!review && <div className="brush-status">
        <strong>{tool} · ({cursor.x}, {cursor.y}) · z={level} · {level * 5} ft</strong>
        <small role="status">
          {ghost && <>{directions[facing]} · {hint}</>}
          {notice || problem?.message || (ghost ? 'Ready to place.' : validation || (tool === 'Fill'
            ? 'Choose a region to preview.' : 'Arrows move · Enter applies · [ ] level · F rotates'))}
        </small>
        {problem?.at && <button disabled={locked} onClick={() => {
          const p = problem.at
          if (p) { switchLevel(p.z); move({ x: p.x, y: p.y }) }
        }}>Go to ({coord(problem.at)})</button>}
        {replace && ghost && 'side' in ghost && replace.kind !== ghost.kind &&
          <button className="gold" disabled={locked} onClick={() => update({ ...ghost, id: replace.id })}>
            Replace {replace.kind} with {ghost.kind}
          </button>}
      </div>}
      {preview && <div className="confirm-edit" role="group" aria-label="Confirm edit">
        <strong>{preview.erase ? 'Erase' : 'Paint'} {cellCount(preview)}?</strong>
        {!!preview.removed.length && <p>Also remove {preview.removed.join(', ')}</p>}
        <button autoFocus onClick={() => setPreview(null)}>Cancel</button>
        <button className="gold" onClick={() => commit(preview)}>{preview.removed.length ? 'Remove together' : 'Apply fill'}</button>
      </div>}
    </section>
    {review ? <MapPreview document={doc} /> : <div className="edit-workspace" data-drawer={drawer}>
      <Palette tool={tool} choose={choose} locked={locked} />
      <div ref={grid} className="map-stage">
        <BattlefieldView scene={scene} editor={<FloorGrid map={map} tool={tool} cursor={cursor}
          level={level} showLower={showLower} ghost={ghost} invalid={!!problem}
          move={move} apply={apply} preview={preview} disabled={locked} />} />
      </div>
      <Inspector tool={tool} selected={selected} choices={choices} select={i => select(i, selection?.cell, selection?.facing)}
        facing={facing} turn={rotate} label={label} setLabel={setLabel} update={update} locked={locked}
        target={target} move={item => {
          setTool(kindOf(item))
          setFacing(facingOf(item))
          setDrawer(null)
          setNotice('Choose a new location or press Escape.')
        }} remove={item => {
          setHistory(edit(h, removeItem(doc, item.id)))
          choose('Select')
          setNotice('Removed ' + kindOf(item) + '.')
        }} cancel={() => choose('Select')} />
    </div>}
  </div>
}
