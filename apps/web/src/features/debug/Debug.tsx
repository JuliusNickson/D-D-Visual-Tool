import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { localSkirmishes } from '../skirmish/roster'
import { DEBUG_HOUND, DEBUG_LOOKOUT, DEBUG_MAP, DEBUG_SCOUT, startDebugFight } from './sandbox'
import '../walks/walks.css'
import '../skirmish/skirmish.css'
import './debug.css'

const options = { retry: false, networkMode: 'always', gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false } as const

export default function Debug() {
  const navigate = useNavigate()
  const [recent] = useState(() => {
    try { return sessionStorage.getItem('vtt.debugFight') } catch { return null }
  })
  const session = useQuery({ ...options, queryKey: ['skirmish-session'], queryFn: localSkirmishes })
  const start = useMutation({
    retry: false, networkMode: 'always',
    mutationFn: async () => {
      if (!session.data) throw new Error('Debug fights need the local editor API and PostgreSQL.')
      return startDebugFight(session.data)
    },
    onSuccess: view => {
      try { sessionStorage.setItem('vtt.debugFight', view.id) } catch { /* The URL still reopens the fight. */ }
      navigate('/battlefield/debug/' + view.id)
    },
  })
  if (session.isPending) return <p role="status">Connecting…</p>
  if (!session.data) return <div className="skirmish">
    <h1>Debug</h1>
    <p role="alert">{session.error?.message ?? 'Debug fights need the local editor API and PostgreSQL.'}</p>
    <button disabled={session.isFetching} onClick={() => session.refetch()}>Reconnect</button>
  </div>
  return <div className="skirmish debug-setup">
    <div className="eyebrow">LOCAL DM · DEBUG</div>
    <h1>Debug fight</h1>
    <p>Start a Lantern Tavern fight with a scout on the south door, a lookout on the balcony and a wide hound on the ground. The Combat controls stay available, and the inspector shows confirmed door and terrain state.</p>
    <ul>
      <li>{DEBUG_SCOUT} stands at Ground (5, 9), on the closed south door, with flight.</li>
      <li>{DEBUG_LOOKOUT} stands at Balcony (9, 3) at 10 ft.</li>
      <li>{DEBUG_HOUND} is 2 × 2 at Ground (1, 7).</li>
      <li>The crate at Ground (2, 2) and both tables stay in place for breaking.</li>
    </ul>
    <p>The library keeps one map named <b>{DEBUG_MAP}</b> and the three debug profiles. Each start creates a new saved fight. The source map is not changed by door or terrain commands.</p>
    {start.error && <p role="alert">{start.error.message}</p>}
    <div className="walk-actions">
      <button className="gold" disabled={start.isPending} onClick={() => start.mutate()}>
        {start.isPending ? 'Starting…' : 'Start tavern debug fight'}
      </button>
      {recent && <Link to={'/battlefield/debug/' + recent}>Reopen last debug fight</Link>}
      <Link to="/battlefield/combat">Open Combat setup</Link>
    </div>
  </div>
}
