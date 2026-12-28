import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import type { MapTemplate, SavedTemplate } from '../../../../../shared/protocol'
import { BattlefieldView } from '../../engine/Battlefield'
import { templateScene } from '../../engine/templateScene'
import { FloorGrid } from './FloorGrid'
import { history, edit, undo, redo, plan, inside, type Change, type Tool, type Point } from './floors'
import { LibraryFailure, type Api } from './library'
import type { Draft } from './drafts'
import { useRecovery } from './useRecovery'
import MapPreview from './MapPreview'

type Props = {
  initial: MapTemplate
  saved?: SavedTemplate
  restored?: Draft
  api?: Api | null
  open: (map: SavedTemplate) => void
}

function download(doc: MapTemplate) {
  const m = doc.mapData
  const sorted = <T extends { id: string }>(items: T[]) => [...items].sort((a,b) => a.id.localeCompare(b.id))
  const mapData = { ...m, surfaces: [...m.surfaces].sort((a,b) => a.z-b.z || a.y-b.y || a.x-b.x),
    edges: sorted(m.edges), connections: sorted(m.connections), props: sorted(m.props), spawns: sorted(m.spawns) }
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...doc, mapData })], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'map.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function cellCount(change: Change) {
  return change.cells.length === 1 ? '1 cell' : change.cells.length + ' cells'
}

export function Editor({ initial, saved, restored, api, open }: Props) {
  const navigate = useNavigate()
  const [h, setHistory] = useState(() => history(initial))
  const doc = h.current
  const map = doc.mapData
  const [tool, setTool] = useState<Tool>('Paint')
  const [cursor, setCursor] = useState<Point>({ x: 0, y: 0 })
  function move(p: Point) {
    setCursor(current => current.x === p.x && current.y === p.y ? current : p)
  }
  const [preview, setPreview] = useState<Change | null>(null)
  const [notice, setNotice] = useState('')
  const [review, setReview] = useState(false)
  const [mode, setMode] = useState<'edit' | 'copy' | 'delete'>('edit')
  const [entry, setEntry] = useState('')
  const grid = useRef<HTMLDivElement>(null)
  const naming = useRef(false)
  const base = useMemo(() => saved ? { id: saved.id, revision: saved.revision } : restored?.base ?? null, [saved, restored])
  const dirty = useMemo(() => !saved || JSON.stringify(saved.document) !== JSON.stringify(doc), [saved, doc])
  const recovery = useRecovery(doc, dirty, base, restored)
  const scene = useMemo(() => templateScene(doc, 0), [doc])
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
  const busy = write.isPending
  const locked = busy || mode !== 'edit' || !!preview
  const canSave = !!api && !locked && dirty && !validation && !conflict && !check.isFetching
  function change(next: typeof mode) {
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
  function apply(points: Point[]) {
    if (locked || review || tool === 'Pan') return
    const change = plan(doc, points, tool)
    if (typeof change === 'string') { setNotice(change); return }
    if (tool === 'Fill' || change.removed.length) {
      setNotice('')
      setPreview(change)
    } else commit(change)
  }
  function step(direction: 'undo' | 'redo') {
    if (locked) return
    setHistory(direction === 'undo' ? undo : redo)
    setNotice('')
  }

  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]')) return
      if (e.key === 'Escape' && !busy) {
        setPreview(null)
        change('edit')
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
            <button type="button" disabled={!!validation} onClick={() => download(doc)}>Export JSON</button>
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
      {write.error && <p role="alert">{write.error.message}</p>}
    </section>
    <section className="library editor-bar brush-bar" aria-label="Ground floor">
      <div className="library-actions tools" role="group" aria-label="Floor tools">
        {(['Paint', 'Erase', 'Fill', 'Pan'] as const).map(t =>
          <button key={t} disabled={locked} aria-pressed={!review && tool === t} onClick={() => {
            setReview(false); setTool(t); setNotice('')
          }}>{t}</button>)}
        <button disabled={locked} aria-pressed={review} onClick={() => setReview(!review)}>Preview</button>
        {!review && <span>Ground · z=0 · 0 ft · {tool} · ({cursor.x}, {cursor.y})</span>}
      </div>
      {!review && <small role="status">{validation || notice || (tool === 'Fill' ? 'Choose a region to preview. Fill empty cells or clear connected stone.' : 'Drag to edit · Ctrl/⌘ Z to undo · Ctrl/⌘ Shift Z to redo · Ctrl/⌘ S to save')}</small>}
      {preview && <div className="confirm-edit" role="group" aria-label="Confirm edit">
        <strong>{preview.erase ? 'Erase' : 'Paint'} {cellCount(preview)}?</strong>
        {!!preview.removed.length && <p>Also remove {preview.removed.join(', ')}</p>}
        <button autoFocus onClick={() => setPreview(null)}>Cancel</button>
        <button className="gold" onClick={() => commit(preview)}>{preview.removed.length ? 'Remove together' : 'Apply fill'}</button>
      </div>}
    </section>
    {review ? <MapPreview document={doc} /> : <div ref={grid}>
      <BattlefieldView scene={scene} editor={<FloorGrid map={map} tool={tool} cursor={cursor}
        move={move} apply={apply} preview={preview} disabled={locked} />} />
    </div>}
  </div>
}
