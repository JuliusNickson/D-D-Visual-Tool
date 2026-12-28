import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useLocation } from 'react-router-dom'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MapTemplate, SavedTemplate } from '../../../../../shared/protocol'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import { library, rememberKey, sessionKey, stoneBoard } from './library'
import MapPreview from './MapPreview'
import './maps.css'

type Api = ReturnType<typeof library>
const editPath = (map: SavedTemplate) => '/maps/' + map.id + '/edit'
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
      <Link className="gold" to="/maps/new">New map</Link>
      <Link to="/maps/new?from=tavern">Copy Lantern Tavern</Link>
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

function NewMap({ api }: { api: Api }) {
  const navigate = useNavigate()
  const copy = new URLSearchParams(useLocation().search).get('from') === 'tavern'
  const create = useMutation({ mutationFn: api.create, retry: false,
    onSuccess: map => navigate(editPath(map), { replace: true }) })
  return <form onSubmit={event => {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const name = String(fields.get('name')).trim()
    create.mutate(copy ? { ...lanternTavern, name } : stoneBoard(name, Number(fields.get('width')), Number(fields.get('height'))))
  }}>
    <h2>{copy ? 'Copy Lantern Tavern' : 'New stone map'}</h2>
    <fieldset disabled={create.isPending}>
      <label>Map name<input required name="name" maxLength={120} pattern=".*\S.*" defaultValue={copy ? 'Lantern Tavern copy' : ''} /></label>
      {!copy && <>{['Width', 'Height'].map(label => <label key={label}>{label}
        <input type="number" required min={1} max={40} defaultValue={20} name={label.toLowerCase()} />
      </label>)}</>}
      <button className="gold">Create map</button>
    </fieldset>
    {create.error && <p role="alert">{create.error.message}</p>}
  </form>
}

function EditMap({ api, map, reload }: { api: Api; map: SavedTemplate; reload: () => Promise<boolean> }) {
  const navigate = useNavigate()
  const client = useQueryClient()
  const [name, setName] = useState(map.document.name)
  const [mode, setMode] = useState<'edit' | 'copy' | 'delete'>('edit')
  const [entry, setEntry] = useState('')
  const dirty = name !== map.document.name
  const [refreshing, setRefreshing] = useState(false)
  useEffect(() => {
    if (!dirty) return
    function warn(event: BeforeUnloadEvent) { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const write = useMutation({
    retry: false,
    mutationFn: async () => {
      if (mode === 'delete') return api.remove(map)
      const doc: MapTemplate = { ...map.document, name: (mode === 'copy' ? entry : name).trim() }
      return mode === 'copy' ? api.create(doc) : api.update(map, doc)
    },
    onSuccess: saved => {
      if (!saved) navigate('/maps', { replace: true })
      else if (saved.id !== map.id) navigate(editPath(saved))
      else client.setQueryData(['library', 'map', map.id], saved)
    },
  })
  function change(next: typeof mode) {
    write.reset()
    setMode(next)
    setEntry(next === 'copy' ? (dirty ? name : name.slice(0, 115) + ' copy') : '')
  }
  async function refresh() {
    if (dirty && !window.confirm('Discard your unsaved name and reload?')) return
    setRefreshing(true)
    if (await reload()) {
      change('edit')
      setName(map.document.name)
    }
    setRefreshing(false)
  }
  return <>
    <section className="library">
      <small>Revision {map.revision} · {date(map.updatedAt)} · {dirty ? 'Unsaved changes' : 'Saved'}</small>
      <form onSubmit={e => { e.preventDefault(); write.mutate() }}>
        <fieldset disabled={write.isPending || refreshing}>
          {mode === 'edit' ? <>
            <label>Map name<input value={name} onChange={e => setName(e.target.value)} required maxLength={120} /></label>
            <button className="gold" disabled={!dirty || !name.trim()}>Save</button>
            <button type="button" onClick={() => change('copy')}>{dirty ? 'Save As' : 'Duplicate'}</button>
            <button type="button" onClick={refresh}>Reload</button>
            <button className="danger" type="button" onClick={() => change('delete')}>Delete</button>
          </> : <>
            <label>{mode === 'delete' ? 'Type “' + map.document.name + '” to delete this map' : 'Copy name'}
              <input required autoFocus maxLength={120} value={entry} onChange={e => setEntry(e.target.value)} />
            </label>
            {mode === 'delete' ? <button className="danger" disabled={entry !== map.document.name}>Confirm delete</button>
              : <button className="gold" disabled={!entry.trim() || entry.trim() === map.document.name}>Save copy</button>}
            <button type="button" onClick={() => change('edit')}>Cancel</button>
          </>}
        </fieldset>
      </form>
      {write.error && <p role="alert">{write.error.message}</p>}
    </section>
    <MapPreview document={map.document} />
  </>
}

function OpenMap({ api, id }: { api: Api; id: string }) {
  const query = useQuery({ queryKey: ['library', 'map', id], queryFn: () => api.open(id),
    retry: false, gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false })
  return <>
    {query.isFetching && <p role="status">Loading map…</p>}
    {query.error && <p role="alert">{query.error.message} {!query.data && <button onClick={() => query.refetch()}>Retry</button>}</p>}
    {query.data && <EditMap key={id + ':' + query.data.revision} api={api} map={query.data}
      reload={async () => (await query.refetch()).isSuccess} />}
  </>
}

export default function Maps() {
  const { id } = useParams()
  const home = useLocation().pathname.replace(/\/$/, '') === '/maps'
  const [key, setKey] = useState(sessionKey)
  const client = useQueryClient()
  function session(value: string) {
    client.removeQueries({ queryKey: ['library'] })
    rememberKey(value)
    setKey(value)
  }
  const api = library(key)
  const unlock = useMutation({
    mutationFn: async (candidate: string) => {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(candidate)) {
        throw new Error('Enter the local editor key in UUID format.')
      }
      await library(candidate).list(null)
    },
    retry: false, gcTime: 0,
    onSuccess: (_, candidate) => { session(candidate); unlock.reset() },
  })
  return <div className="map-preview">
    <section className="library" aria-label="Map library">
      <div className="library-actions">
        <h2>Map library</h2>
        {!home && <Link to="/maps">All maps</Link>}
        {key && <button onClick={() => session('')}>Lock library</button>}
      </div>
      {!key ? <details open={!home}>
        <summary>Unlock local DM library</summary>
        <p>Use the editor key from your local API session. The library requires PostgreSQL. Lantern Tavern works offline.</p>
        <form onSubmit={event => {
          event.preventDefault()
          unlock.mutate(String(new FormData(event.currentTarget).get('key')).trim().toLowerCase())
        }}>
          <fieldset disabled={unlock.isPending}>
            <label>DM key<input name="key" required autoComplete="off" type="password" maxLength={36} /></label>
            <button className="gold">Unlock</button>
          </fieldset>
        </form>
        {unlock.error && <p role="alert">{unlock.error.message}</p>}
      </details> : home ? <Library api={api} /> : !id && <NewMap api={api} />}
    </section>
    {home && <MapPreview document={lanternTavern} />}
    {key && id && <OpenMap api={api} id={id} />}
  </div>
}
