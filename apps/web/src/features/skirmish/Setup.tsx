import { Waystation } from '../combat/Waystation'
import { Link, useSearchParams } from 'react-router-dom'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import type { CombatView, SkirmishView } from '../../../../../shared/protocol'
import { uuid } from '../../services/localEditor'
import { Placement } from './Placement'
import type { SkirmishApi } from './roster'

const options = { retry: false, networkMode: 'always', gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false } as const

export type SetupProps = {
  api: SkirmishApi
  /** Changes with the editor session, so lists are read again after a refresh. */
  stamp: number
  refreshing: boolean
  refresh: () => void
  /** Present while an earlier skirmish is still open. */
  back?: () => void
  /** Why the DM is here again. */
  notice?: string
  recent?: string
} & (
  | { onStart: (api: SkirmishApi, view: SkirmishView) => void; onCombat?: never }
  | { onCombat: (view: CombatView) => void; onStart?: never }
)

function MapChoice({ api, stamp, choose }: Pick<SetupProps, 'api' | 'stamp'> & { choose: (id: string) => void }) {
  const list = useInfiniteQuery({
    ...options, queryKey: ['skirmish-maps', stamp], initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api.maps.list(pageParam), getNextPageParam: p => p.nextCursor,
  })
  const items = list.data?.pages.flatMap(p => p.items) ?? []
  return <section className="walk-panel" aria-label="Choose a map">
    <h2>Choose a saved map</h2>
    {list.isPending && <p role="status">Loading maps…</p>}
    {list.error && <p role="alert">{list.error.message}</p>}
    {list.isSuccess && !items.length && <p>No saved maps yet. <Link to="/maps">Create one in Maps</Link>, save it, then refresh this list.</p>}
    <ul className="skirmish-list">{items.map(map => <li key={map.id}><button onClick={() => choose(map.id)}>
      <span>{map.name}<small>{map.width && map.height ? map.width + ' × ' + map.height + ' · ' : ''}Revision {map.revision}</small></span>
    </button></li>)}</ul>
    {list.hasNextPage && <button disabled={list.isFetching} onClick={() => list.fetchNextPage()}>Load more maps</button>}
  </section>
}

export function Setup(props: SetupProps) {
  const { api, stamp, refreshing, refresh, back, notice } = props
  const [search, setSearch] = useSearchParams()
  const asked = search.get('map')
  const id = asked && uuid.test(asked) ? asked : null
  const map = useQuery({
    ...options, queryKey: ['skirmish-map', id], enabled: !!id,
    queryFn: () => {
      if (!id) throw new Error('Choose a map.')
      return api.maps.open(id)
    },
  })
  const leave = () => setSearch({}, { replace: true })
  if (id && map.data) return <Placement key={id} {...props} map={map.data} leave={leave} />
  return <div className="map-preview skirmish">
    <header>
      <div>
        <div className="eyebrow">{props.onCombat ? 'SAVED COMBAT' : 'NEW SKIRMISH'} · LOCAL DM</div>
        <h1>{props.onCombat ? 'Combat' : 'Skirmish'}</h1>
      </div>
      <div className="walk-actions">
        {back && <button onClick={back}>Back to current skirmish</button>}
        <button disabled={refreshing} onClick={refresh}>Refresh list</button>
      </div>
    </header>
    {props.recent && <div className="walk-actions"><Link className="combat-resume" to={'/battlefield/combat/' + props.recent}>Reopen last combat →</Link></div>}
    {!id && props.onCombat && <Waystation api={api} open={props.onCombat} />}
    {notice && <p role="alert">{notice}</p>}
    {id && !map.error && <p role="status">Opening map…</p>}
    {id && map.error && <><p role="alert">{map.error.message}</p>
      <div className="walk-actions">
        <button disabled={map.isFetching} onClick={() => map.refetch()}>Try again</button>
        <button onClick={leave}>Choose another map</button>
      </div></>}
    {!id && <MapChoice api={api} stamp={stamp} choose={next => setSearch({ map: next })} />}
  </div>
}
