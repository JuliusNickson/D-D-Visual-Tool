import { useState } from 'react'
import { Link, useNavigate, useParams, useLocation } from 'react-router-dom'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MapTemplate, SavedTemplate } from '../../../../../shared/protocol'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import { localLibrary, stoneBoard, type Api } from './library'
import { listDrafts, clearDraft, type Draft } from './drafts'
import { EncounterViewer } from './EncounterViewer'
import { lastEncounter } from './encounter'
import { ImportMap } from './ImportMap'
import { Editor } from './Editor'
import MapPreview from './MapPreview'
import './maps.css'

const date = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function Library({ api }: { api: Api }) {
  const list = useInfiniteQuery({
    queryKey: ['library', 'list'], initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api.list(pageParam),
    getNextPageParam: last => last.nextCursor, retry: false, gcTime: 0,
  })
  const items = list.data?.pages.flatMap(p => p.items) ?? []
  return <>
    <div className="library-actions">
      <button disabled={list.isFetching} onClick={() => list.refetch()}>Refresh</button>
    </div>
    {list.isPending && <p role="status">Loading maps…</p>}
    {list.error && <p role="alert">{list.error.message}</p>}
    {list.isSuccess && !items.length && <p>No saved maps yet. Start with a stone floor or a copy of the tavern.</p>}
    <ul>{items.map(item => <li key={item.id}>
      <div><strong>{item.name}</strong><small>{item.width && item.height ? item.width + ' × ' + item.height : 'Unknown size'} · Revision {item.revision} · {date(item.updatedAt)}</small></div>
      <Link to={'/maps/' + item.id + '/edit'} aria-label={'Open ' + item.name}>Open</Link>
    </li>)}</ul>
    {list.hasNextPage && <button disabled={list.isFetching} onClick={() => list.fetchNextPage()}>Load more</button>}
  </>
}


function NewMap({ start }: { start: (doc: MapTemplate) => void }) {
  const copy = new URLSearchParams(useLocation().search).get('from') === 'tavern'
  return <form className="library" onSubmit={event => {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const name = String(fields.get('name')).trim()
    const doc = copy ? { ...lanternTavern, name } : stoneBoard(name, Number(fields.get('width')), Number(fields.get('height')))
    if (fields.get('ground') === 'blank') doc.mapData.surfaces = []
    start(doc)
  }}>
    <h2>{copy ? 'Copy Lantern Tavern' : 'New map'}</h2>
    <p>Start a local draft. Choose Save when it’s ready for the library.</p>
    <fieldset>
      <label>Map name<input name="name" maxLength={120} placeholder="Untitled map" defaultValue={copy ? 'Lantern Tavern copy' : ''} /></label>
      {!copy && <>{['Width', 'Height'].map(label => <label key={label}>{label}
        <input type="number" required min={1} max={40} defaultValue={20} name={label.toLowerCase()} />
      </label>)}
        <label>Ground<select name="ground"><option value="stone">Stone floor</option><option value="blank">Blank grid</option></select></label>
      </>}
      <button className="gold">Create map</button>
    </fieldset>
  </form>
}

function Recovery() {
  const [later, setLater] = useState<string[]>([])
  const [failed, setFailed] = useState(false)
  const drafts = useQuery({ queryKey: ['drafts'], queryFn: listDrafts, gcTime: 0, retry: false, networkMode: 'always' })
  const items = drafts.data?.items.filter(d => !later.includes(d.id))
  async function discard(d: Draft) {
    if (!window.confirm('Discard the local draft of “' + (d.document.name || 'Untitled map') + '”?')) return
    try {
      await clearDraft(d.id, d.sequence)
      await drafts.refetch()
    } catch { setFailed(true) }
  }
  return <>
    {(failed || drafts.error) && <p role="alert">Local recovery is unavailable. Save manually or export a copy.</p>}
    {!!drafts.data?.invalid && <p role="alert">An unreadable draft was skipped. Your maps are unchanged.</p>}
    {!!items?.length && <section className="recovery" aria-label="Local drafts">
      <h3>Recover unsaved work</h3>
      <ul>{items.map(d => <li key={d.id}>
        <div><strong>{d.document.name || 'Untitled map'}</strong><small>{date(new Date(d.updated).toISOString())} · {d.base ? 'Based on revision ' + d.base.revision : 'New map'}</small></div>
        <div className="library-actions">
          <Link className="gold" to={'/maps/new?restore=' + d.id}>Restore</Link>
          <button onClick={() => setLater([...later, d.id])}>Keep for later</button>
          <button className="danger" onClick={() => discard(d)}>Discard</button>
        </div>
      </li>)}</ul>
    </section>}
  </>
}

function Workspace({ api, id }: { api?: Api | null; id?: string }) {
  const navigate = useNavigate()
  const client = useQueryClient()
  const { search } = useLocation()
  const restore = !id && new URLSearchParams(search).get('restore')
  const [created, setCreated] = useState<MapTemplate>()
  const draft = useQuery({
    queryKey: ['restore', restore], enabled: !!restore, retry: false, networkMode: 'always',
    gcTime: 0, staleTime: Infinity, queryFn: async () => {
      const found = (await listDrafts()).items.find(d => d.id === restore)
      if (!found) throw new Error('Draft unavailable. Return to Maps to check local recovery.')
      return found
    },
  })
  const saved = useQuery({
    queryKey: ['library', 'map', id], enabled: !!id && !!api, gcTime: 0, staleTime: Infinity, retry: false,
    queryFn: () => {
      if (!id || !api) throw new Error('Reconnect to the library.')
      return api.open(id)
    },
  })
  function open(map: SavedTemplate) {
    client.setQueryData(['library', 'map', map.id], map)
    if (map.id !== id) navigate('/maps/' + map.id + '/edit', { replace: true })
  }
  if (!id && !restore && !created) return new URLSearchParams(search).get('from') === 'file'
    ? <ImportMap start={setCreated} /> : <NewMap start={setCreated} />
  if (saved.error || draft.error) return <p role="alert">{saved.error?.message ?? draft.error?.message}
    {saved.error && <button onClick={() => saved.refetch()}>Retry</button>}</p>
  const initial = id ? saved.data?.document : draft.data?.document ?? created
  if (!initial) return <p>{id && !api ? 'Connect to open this saved map.' : 'Opening map…'}</p>
  return <Editor api={api} initial={initial} saved={saved.data} restored={draft.data} open={open} />
}

export default function Maps() {
  const { id, encounterId } = useParams()
  const previous = lastEncounter()
  const home = useLocation().pathname.replace(/\/$/, '') === '/maps'
  const session = useQuery({
    queryKey: ['library', 'session'], queryFn: localLibrary, networkMode: 'always',
    retry: false, gcTime: 0, staleTime: Infinity,
  })
  const api = session.data
  return <div className="map-preview">
    <section className={home ? 'library' : 'library compact'} aria-label="Map library">
      <div className="library-actions">
        {home ? <h2>Map library</h2> : <Link to="/maps">All maps</Link>}
        {home && <><Link className="gold" to="/maps/new">New map</Link>
          <Link to="/maps/new?from=tavern">Copy Lantern Tavern</Link>
          <Link to="/maps/new?from=file">Import JSON</Link></>}
        {api && previous && !encounterId && <Link to={'/maps/test/' + previous}>View test encounter</Link>}
        {api && <span className="eyebrow">LOCAL DM</span>}
        {session.isPending && <span role="status">Connecting…</span>}
        {session.error && <span role="alert">{session.error.message}</span>}
        {api === null && <span>Local library disabled. Drafts stay on this device.</span>}
        {(session.error || api === null) && <button onClick={() => session.refetch()}>Reconnect</button>}
      </div>
      {home && <Recovery />}
      {home && api && <Library api={api} />}
    </section>
    {home ? <MapPreview document={lanternTavern} /> : encounterId
      ? api && <EncounterViewer api={api} id={encounterId} key={encounterId} />
      : <Workspace api={api} id={id} />}
  </div>
}
