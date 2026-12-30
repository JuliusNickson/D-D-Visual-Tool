import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LibraryFailure, uuid } from '../../services/localEditor'
import { Overview } from './Overview'
import { Setup } from './Setup'
import { localSkirmishes } from './roster'
import type { Confirmed } from './useMoves'
import '../profiles/profiles.css'
import '../walks/walks.css'
import './skirmish.css'

const options = { retry: false, networkMode: 'always', gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false } as const

// Reloading the tab reopens its skirmish. It never starts one.
const shortcut = 'vtt.skirmish'
function remembered() {
  try {
    const id = sessionStorage.getItem(shortcut)
    return id && uuid.test(id) ? id : null
  } catch { return null }
}
const ended = (e: unknown) => e instanceof LibraryFailure && e.status === 404

export default function Skirmish() {
  const client = useQueryClient()
  const [id, setId] = useState(remembered)
  const [preparing, setPreparing] = useState(false)
  const [started, setStarted] = useState(false)
  const [endedId, setEnded] = useState<string | null>(null)
  const session = useQuery({ ...options, queryKey: ['skirmish-session'], queryFn: localSkirmishes })
  const api = session.data
  const current = useQuery({
    ...options, queryKey: ['skirmish', id], enabled: !!api && !!id,
    queryFn: async (): Promise<Confirmed> => {
      if (!api || !id) throw new Error('Start a skirmish first.')
      return { view: await api.read(id), routes: {} }
    },
  })
  const confirm = (next: Confirmed) => client.setQueryData<Confirmed>(['skirmish', next.view.id], next)
  const refresh = useMutation({
    retry: false, networkMode: 'always',
    mutationFn: async (key: string) => {
      // A restarted API issues a new session, so always ask again.
      const next = await localSkirmishes()
      if (!next) throw new Error('The local editor is disabled.')
      return { next, view: await next.read(key) }
    },
    onSuccess: ({ next, view }) => {
      client.setQueryData(['skirmish-session'], next)
      confirm({ view, routes: {} })
    },
  })
  const over = !!id && (endedId === id || ended(refresh.error) || (!current.data && ended(current.error)))
  const confirmed = over ? undefined : current.data
  const failure = refresh.error ?? (confirmed ? null : current.error)

  if (session.isPending) return <p role="status">Connecting…</p>
  if (!api) return <div className="skirmish">
    <h1>Skirmish</h1>
    {session.error ? <p role="alert">{session.error.message}</p>
      : <p>A skirmish needs the local editor API and PostgreSQL. You can still open the battlefield and Lantern Tavern.</p>}
    <button disabled={session.isFetching} onClick={() => session.refetch()}>Reconnect</button>
  </div>

  if (confirmed && !preparing) return <Overview key={confirmed.view.id} api={api} confirmed={confirmed} started={started}
    busy={refresh.isPending} error={refresh.error?.message} refresh={refresh.mutate} prepare={() => setPreparing(true)}
    onConfirm={confirm} onEnd={setEnded} />

  if (id && !over && !preparing) return <div className="skirmish">
    <h1>Skirmish</h1>
    {failure && !refresh.isPending ? <>
      <p role="alert">{failure.message}</p>
      <div className="walk-actions">
        <button onClick={() => refresh.mutate(id)}>Try again</button>
        <button onClick={() => setPreparing(true)}>Set up another</button>
      </div>
    </> : <p role="status">Opening your skirmish…</p>}
  </div>

  return <Setup api={api} stamp={session.dataUpdatedAt} refreshing={session.isFetching} refresh={() => session.refetch()}
    notice={over ? 'The last skirmish ended or was replaced.' : undefined}
    back={id && !over ? () => setPreparing(false) : undefined}
    onStart={(next, view) => {
      client.setQueryData(['skirmish-session'], next)
      confirm({ view, routes: {} })
      refresh.reset()
      setId(view.id)
      setStarted(true)
      setPreparing(false)
      try { sessionStorage.setItem(shortcut, view.id) } catch { /* Optional tab shortcut. */ }
    }} />
}
