import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { CombatCommand, CombatOutcome, CombatView } from '../../../../../shared/protocol'
import { LibraryFailure, uuid } from '../../services/localEditor'
import { Setup } from '../skirmish/Setup'
import { localSkirmishes } from '../skirmish/roster'
import { command, logKey, readCombat } from './api'
import { Turns } from './Turns'
import '../profiles/profiles.css'
import '../walks/walks.css'
import '../skirmish/skirmish.css'
import './combat.css'

const options = { retry: false, networkMode: 'always', gcTime: 0, staleTime: Infinity,
  refetchOnReconnect: false, refetchOnWindowFocus: false } as const
const shortcut = 'vtt.lastCombat'
function recent() {
  try {
    const value = localStorage.getItem(shortcut)
    return value && uuid.test(value) ? value : undefined
  } catch { return undefined }
}

function Prepare() {
  const navigate = useNavigate()
  const client = useQueryClient()
  const session = useQuery({ ...options, queryKey: ['skirmish-session'], queryFn: localSkirmishes })
  if (session.isPending) return <p role="status">Connecting…</p>
  if (!session.data) return <div className="skirmish">
    <h1>Combat</h1>
    <p role="alert">{session.error?.message ?? 'Saved combat needs the local editor API and PostgreSQL.'}</p>
    <button disabled={session.isFetching} onClick={() => session.refetch()}>Reconnect</button>
  </div>
  return <Setup api={session.data} stamp={session.dataUpdatedAt} refreshing={session.isFetching}
    refresh={() => session.refetch()} recent={recent()} onCombat={view => {
      client.setQueryData(['combat', view.id], view)
      navigate('/battlefield/combat/' + view.id, { replace: true })
    }} />
}

function Saved({ id, debug = false }: { id: string; debug?: boolean }) {
  const client = useQueryClient()
  const key = ['combat', id]
  const [message, setMessage] = useState('')
  const [last, setLast] = useState<{ revision: number; command: CombatCommand; outcome?: CombatOutcome } | null>(null)
  const state = useQuery({ ...options, queryKey: key, queryFn: async () => {
    const view = await readCombat(id)
    const previous = client.getQueryData<CombatView>(key)
    if (previous && view.revision < previous.revision) throw new Error('Received an older combat revision.')
    return view
  } })
  const view = state.data
  useEffect(() => {
    if (!view) return
    try {
      if (debug) sessionStorage.setItem('vtt.debugFight', view.id)
      else localStorage.setItem(shortcut, view.id)
    } catch { /* The URL still reopens the fight. */ }
  }, [view, debug])

  const write = useMutation({
    retry: false, networkMode: 'always',
    mutationFn: ({ before, action }: { before: CombatView; action: CombatCommand }) => command(before, action),
    onSuccess: ({ view: next, outcome }, { action }) => {
      setLast({ revision: next.revision, command: action, outcome })
      client.setQueryData<CombatView>(key, old => old && old.revision > next.revision ? old : next)
      setMessage('')
    },
    onError: async error => {
      if (error instanceof LibraryFailure && error.status === 422) {
        setMessage(error.message)
        return
      }
      // A lost reply may already have committed. Read once with a fresh editor session.
      const result = await state.refetch()
      if (result.isSuccess) setMessage(error instanceof LibraryFailure && error.status === 412
        ? 'Another tab changed this combat. Review the latest turn.'
        : 'Reply unavailable. Check the refreshed combat and its log before acting again.')
    },
  })
  const busy = state.isFetching || write.isPending
  const refresh = () => {
    setMessage('')
    void state.refetch()
    void client.invalidateQueries({ queryKey: logKey(id) })
  }
  if (!view) return <div className="skirmish">
    <h1>Combat</h1>
    {state.isPending ? <p role="status">Opening saved combat…</p> : <>
      <p role="alert">{state.error?.message}</p>
      <div className="walk-actions"><button disabled={busy} onClick={refresh}>Reconnect</button>
        <Link to={debug ? '/battlefield/debug' : '/battlefield/combat'}>{debug ? 'New debug fight' : 'New combat'}</Link></div>
    </>}
  </div>
  const error = state.error ? 'Updates paused. Reconnect to check the latest turn. ' + state.error.message : message
  return <Turns view={view} busy={busy} error={error} refresh={refresh} offline={state.isError} debug={debug}
    last={last?.revision === view.revision ? last : null}
    send={action => {
      if (!busy && !state.isError) {
        setMessage('')
        write.mutate({ before: view, action })
      }
    }} />
}

export default function Combat({ debug = false }: { debug?: boolean }) {
  const { id } = useParams()
  return id ? <Saved key={id} id={id} debug={debug} /> : <Prepare />
}
