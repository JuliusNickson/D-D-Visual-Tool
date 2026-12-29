import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { LibraryFailure, type Api } from './library'
import { changes } from './encounter'
import MapPreview from './MapPreview'

const options = { gcTime: 0, retry: false, refetchOnWindowFocus: false } as const

export function EncounterViewer({ api, id }: { api: Api; id: string }) {
  const [latest, setLatest] = useState(false)
  const [limit, setLimit] = useState(10)
  const snapshot = useQuery({ ...options, queryKey: ['test-encounter', id], queryFn: () => api.encounter(id) })
  const copy = snapshot.data
  const source = copy?.source.templateId
  const library = useQuery({
    ...options, queryKey: ['test-source', source], enabled: !!source,
    queryFn: async () => source ? api.open(source) : null,
  })
  const current = library.isError ? null : library.data
  const rows = useMemo(() => current && copy ? changes(copy.document, current.document) : [], [copy, current])
  if (snapshot.error) return <div className="library">
    <p role="alert">{snapshot.error.message}</p>
    <div><button onClick={() => snapshot.refetch()}>Retry</button></div>
  </div>
  if (!copy) return <p role="status">Opening test encounter…</p>
  const showLatest = latest && !!current
  return <>
    <section className="library comparison" aria-label="Test encounter">
      <div className="library-actions">
        <h2>Test encounter · revision {copy.source.sourceRevision}</h2>
        <button disabled={snapshot.isFetching || library.isFetching} onClick={() => {
          setLatest(false)
          setLimit(10)
          void snapshot.refetch()
          void library.refetch()
        }}>Refresh comparison</button>
        {current && <Link to={'/maps/' + source + '/edit'}>Edit source map</Link>}
      </div>
      <small>Read-only copy. Creating another test or restarting the API removes it.</small>
      {library.isPending && <p role="status">Checking saved map…</p>}
      {library.error && <p role="status">{library.error instanceof LibraryFailure && library.error.status === 404
        ? 'Source map unavailable. The encounter copy is still here.' : 'Cannot compare the saved map. The encounter copy is still here.'}</p>}
      {current && <>
        <div className="library-actions">
          <button aria-pressed={!showLatest} onClick={() => setLatest(false)}>Encounter · revision {copy.source.sourceRevision}</button>
          <button aria-pressed={showLatest} onClick={() => setLatest(true)}>Saved map · revision {current.revision}</button>
          <span role="status">{rows.length ? rows.length + (rows.length === 1 ? ' change' : ' changes') : 'Maps match'}</span>
        </div>
        {!!rows.length && <div className="change-list">
          <table aria-label="Changes since capture">
            <thead><tr><th>Encounter</th><th>Saved map</th></tr></thead>
            <tbody>{rows.slice(0, limit).map(row => <tr key={row.id}>
              <td>{row.from ?? 'Added later'}</td><td>{row.to ?? 'Removed'}</td>
            </tr>)}</tbody>
          </table>
          {rows.length > limit && <button onClick={() => setLimit(limit + 20)}>Show more changes</button>}
        </div>}
      </>}
    </section>
    <MapPreview key={showLatest ? 'latest' : 'copy'} document={showLatest ? current.document : copy.document} />
  </>
}
