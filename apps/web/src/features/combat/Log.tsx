import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import type { CombatView } from '../../../../../shared/protocol'
import { logKey, readHistory } from './api'
import { describe, type Names } from './history'

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

/** The server's record of accepted changes. Each confirmed revision reads it again, so nothing is guessed here. */
export function Log({ view, names }: { view: CombatView; names: Names }) {
  const log = useInfiniteQuery({
    queryKey: [...logKey(view.id), view.revision], initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) => readHistory(view, pageParam),
    getNextPageParam: last => {
      const oldest = last.events[last.events.length - 1].revision
      return oldest > 1 ? oldest : undefined
    },
    placeholderData: keepPreviousData, retry: false, networkMode: 'always', gcTime: 0, staleTime: Infinity,
    refetchOnReconnect: false, refetchOnWindowFocus: false,
  })
  const events = log.data?.pages.flatMap(p => p.events) ?? []
  return <section className="walk-panel combat-log" aria-label="Combat log">
    <h2>Combat log</h2>
    {log.isPending && <p role="status">Loading the log…</p>}
    {log.error && <p role="status">The log is out of date. {log.error.message}{' '}
      <button disabled={log.isFetching} onClick={() => log.refetch()}>Reload log</button></p>}
    {!!events.length && <ol className="skirmish-log" tabIndex={0} aria-label="Accepted changes, newest first">
      {events.map(({ revision, at, command, outcome }) => <li key={revision}>
        <span>{command?.kind === 'applyCondition' && '#' + revision + ' · '}{describe(command, outcome, names)}</span>
        {command?.kind === 'overrideHp' && <q>{command.reason}</q>}
        <small>Revision {revision} · <time dateTime={at}>{time(at)}</time></small>
      </li>)}
    </ol>}
    {log.hasNextPage && !log.isPlaceholderData && <button disabled={log.isFetching} onClick={() => log.fetchNextPage()}>Show earlier</button>}
    <small>Newest first. Only the DM can read this log.</small>
  </section>
}
