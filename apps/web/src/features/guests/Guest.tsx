import { useEffect, useMemo, useState } from 'react'
import type { GuestAction, GuestIntent, GuestUpdate, GuestSubscribe } from '../../../../../shared/protocol'
import { BattlefieldView } from '../../engine/Battlefield'
import { templateScene } from '../../engine/templateScene'
import type { SceneToken } from '../../engine/sceneData'
import { validUpdate } from './check'

export function Guest({ path, session, leave }: { path: string; session: string; leave: () => void }) {
  const [update, setUpdate] = useState<GuestUpdate>()
  const [status, setStatus] = useState('Connecting')
  const [attempt, reconnect] = useState(0)
  const [level, setLevel] = useState<number | null>(null)
  const [pending, setPending] = useState<GuestIntent>()
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let disposed = false
    let timer = 0
    let failures = 0
    let socket: WebSocket
    function open() {
      const ws = new WebSocket('ws://' + location.host + path + '/ws')
      socket = ws
      ws.onopen = () => {
        if (!disposed) ws.send(JSON.stringify({ session } satisfies GuestSubscribe))
      }
      ws.onmessage = (event) => {
        if (disposed || ws !== socket) return
        try {
          const next: unknown = JSON.parse(event.data)
          if (!validUpdate(next)) throw Error()
          failures = 0
          setUpdate((old) => (old && old.sequence > next.sequence ? old : next))
          setStatus('Live')
        } catch {
          ws.close()
        }
      }
      ws.onclose = () => {
        if (disposed || ws !== socket) return
        setStatus('Reconnecting')
        if (++failures <= 3) timer = window.setTimeout(open, failures * 1000)
        else {
          setUpdate(undefined)
          setStatus('Disconnected')
        }
      }
    }
    open()
    return () => {
      disposed = true
      clearTimeout(timer)
      socket.close()
    }
  }, [path, session, attempt])
  const v = update?.view
  const levels = [...new Set(v?.battlefield.surfaces.map((s) => s.z))].sort((a, b) => a - b)
  const shown = level !== null && levels.includes(level) ? level : null
  const scene = useMemo(() => {
    if (!v) return
    const base = templateScene({ schemaVersion: 1, name: '', mapData: { ...v.battlefield, spawns: [] } }, shown)
    const tokens = v.combatants
      .filter((c) => shown === null || c.position.z === shown)
      .map((c): SceneToken => ({
        id: c.id,
        name: c.name,
        cell: c.position,
        size: c.sizeCells,
        team: c.kind === 'player' ? 'ally' : 'enemy',
        role: c.kind,
        controllable: false,
        assetId: 'token_base_generic',
        facingYaw: 0,
        route: [],
      }))
    return { ...base, tokens, notice: 'Revealed terrain' }
  }, [v, shown])
  const live = status === 'Live'
  async function post(intent: GuestIntent) {
    setSending(true)
    setPending(intent)
    setMessage('')
    try {
      const res = await fetch(path + '/commands', {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(7500),
        headers: { Authorization: 'Bearer ' + session, 'Content-Type': 'application/json' },
        body: JSON.stringify(intent),
      })
      if (res.status >= 500) throw Error()
      setPending(undefined)
      if (res.status !== 204) setMessage('Command declined. Check the turn and your connection.')
      else setMessage('Confirmed')
    } catch {
      setMessage('Reply lost. Check the board or retry the same request.')
    } finally {
      setSending(false)
    }
  }
  function send(command: GuestAction) {
    if (update && live && !pending)
      void post({ requestId: crypto.randomUUID(), expectedSequence: update.sequence, command })
  }
  return (
    <main className="guest">
      <header>
        <div>
          <div className="eyebrow">TACTICAL TABLETOP · {v?.role.toUpperCase() ?? 'GUEST'}</div>
          <h1>{v ? 'Round ' + v.round + ' · ' + v.phase : 'Joining combat'}</h1>
        </div>
        <span role="status">{status}</span>
        {!live && (
          <button
            onClick={() => {
              setStatus('Connecting')
              reconnect((n) => n + 1)
            }}
          >
            Reconnect
          </button>
        )}
        <button onClick={leave}>Leave room</button>
      </header>
      {status === 'Disconnected' && <p role="alert">Check your connection or ask the DM for a new invitation.</p>}
      {v && scene && (
        <div className="guest-layout">
          <section>
            {levels.length > 1 && (
              <label>
                Floor{' '}
                <select
                  value={shown ?? ''}
                  onChange={(e) => setLevel(e.target.value === '' ? null : Number(e.target.value))}
                >
                  <option value="">All levels</option>
                  {levels.map((z) => (
                    <option key={z} value={z}>
                      {z * 5} ft
                    </option>
                  ))}
                </select>
              </label>
            )}
            {scene.surfaces.length || scene.tokens.length ? (
              <BattlefieldView scene={scene} />
            ) : (
              <p>Waiting for the DM to reveal the battlefield.</p>
            )}
          </section>
          <aside>
            <h2>Initiative</h2>
            <ol>
              {v.order.map((key) => (
                <li key={key} aria-current={v.current === key ? 'step' : undefined}>
                  {v.combatants.find((c) => c.id === key)?.name} {v.current === key && <b>Current</b>}
                </li>
              ))}
            </ol>
            {v.owned.map((a) => (
              <section key={a.id}>
                <h2>{v.combatants.find((c) => c.id === a.id)?.name}</h2>
                <p>
                  HP {a.currentHp} / {a.maximumHp} · {a.temporaryHp} temporary
                </p>
                <p>
                  Walk {a.remainingFeet} ft · Fly {a.remainingFlightFeet} ft
                </p>
                <fieldset disabled={!live || !!pending || v.phase !== 'active'}>
                  {(['action', 'bonusAction', 'reaction'] as const).map((resource, i) => (
                    <button
                      key={resource}
                      disabled={!a[resource] || (resource !== 'reaction' && v.current !== a.id)}
                      onClick={() => send({ kind: 'spend', combatantId: a.id, resource })}
                    >
                      {a[resource] ? 'Spend ' : 'Used · '}
                      {['action', 'bonus action', 'reaction'][i]}
                    </button>
                  ))}
                  {v.current === a.id && (
                    <button className="gold" onClick={() => send({ kind: 'endTurn', combatantId: a.id })}>
                      End turn
                    </button>
                  )}
                </fieldset>
              </section>
            ))}
            <p role="status">{message}</p>
            {pending && !sending && (
              <>
                <button disabled={!live} onClick={() => post(pending)}>
                  Retry request
                </button>
                <button
                  onClick={() => {
                    setPending(undefined)
                    setMessage('')
                  }}
                >
                  Dismiss
                </button>
              </>
            )}
          </aside>
        </div>
      )}
    </main>
  )
}
