import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { CombatView, InviteSpec, SavedRoom } from '../../../../../shared/protocol'
import { localEditor } from '../../services/localEditor'
import { readCombat } from '../combat/api'
import { id, object, validRoom } from './check'
import './rooms.css'

type Props = { view: CombatView; names: string[] }
async function admin(path: string, method = 'GET', body?: object) {
  const send = await localEditor()
  if (!send) throw Error()
  return send('/api/v1/' + path, method, body)
}
export function Lobby({ view, names }: Props) {
  const [enabled, enable] = useState(false)
  const [selected, select] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const client = useQueryClient()
  const path = 'combats/' + view.id
  const rooms = useQuery({
    queryKey: ['lobby', view.id],
    enabled,
    retry: false,
    refetchInterval: (q) => (q.state.data?.length ? 2000 : false),
    queryFn: async () => {
      const data = await admin(path + '/lobby')
      if (!Array.isArray(data) || !data.every(validRoom)) throw Error()
      return data as SavedRoom[]
    },
  })
  const room = rooms.data?.find((r) => r.roomId === selected) ?? rooms.data?.[0]
  const sync = useQuery({
    queryKey: ['lobby-sync', view.id],
    enabled: enabled && !!room,
    retry: false,
    refetchInterval: 2000,
    queryFn: async () => {
      const next = await readCombat(view.id)
      client.setQueryData<CombatView>(['combat', view.id], (old) =>
        !old || next.revision > old.revision ? next : old,
      )
      return next.revision
    },
  })
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch {
      setError('Room change failed. Check ownership, refresh and try again.')
    } finally {
      await rooms.refetch()
      setBusy(false)
    }
  }
  return (
    <details
      className="lobby"
      onToggle={(e) => {
        if (e.currentTarget.open) enable(true)
      }}
    >
      <summary>Multiplayer {room && '· ' + room.members.length + ' invited or joined'}</summary>
      {rooms.isError ? (
        <p>
          Lobby unavailable. Enable the guest listener and build the guest app.{' '}
          <button onClick={() => rooms.refetch()}>Refresh lobby</button>
        </p>
      ) : (
        rooms.data && (
          <fieldset disabled={busy}>
            {rooms.data.length > 1 && (
              <select aria-label="Room" value={room?.roomId} onChange={(e) => select(e.target.value)}>
                {rooms.data.map((r) => (
                  <option key={r.roomId}>{r.roomId}</option>
                ))}
              </select>
            )}
            {room ? (
              <Room key={room.roomId} {...{ view, names, room, run }} />
            ) : (
              <button
                onClick={() =>
                  run(async () => {
                    const result = await admin(path + '/rooms', 'POST')
                    if (!validRoom(result)) throw Error()
                    select(result.roomId)
                  })
                }
              >
                Create room
              </button>
            )}
          </fieldset>
        )
      )}
      {sync.isError && <p role="alert">Combat sync interrupted. Refresh combat before acting.</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  )
}
const empty: InviteSpec = { role: 'spectator', tokens: [], owned: [], cells: [], objects: [] }
const toggle = (list: string[], key: string) =>
  list.includes(key) ? list.filter((i) => i !== key) : [...list, key]
function Room({
  room,
  view,
  names,
  run,
}: Props & { room: SavedRoom; run: (fn: () => Promise<void>) => Promise<void> }) {
  const [member, setMember] = useState('')
  const [spec, set] = useState(empty)
  const [code, show] = useState<{ key: string; secret: string; seconds: number }>()
  const [copy, setCopy] = useState('')
  const path = 'saved-rooms/' + room.roomId
  const target = path + '/members/' + member
  const map = view.document.mapData
  const levels = [...new Set(map.surfaces.map((c) => c.z))].sort((a, b) => a - b)
  const objects = [...map.props, ...map.edges, ...map.connections]
  const current = room.members.find((m) => m.memberId === member)
  function choose(key: string) {
    setMember(key)
    set(room.members.find((m) => m.memberId === key)?.spec ?? empty)
    show(undefined)
    setCopy('')
  }
  async function save() {
    const body = { ...spec, objects: spec.objects.filter((key) => objects.some((o) => o.id === key)) }
    if (member) {
      await admin(target + '/reveal', 'POST', body)
      choose('')
      return
    }
    show(undefined)
    const data = await admin(path + '/invitations', 'POST', body)
    if (
      !object(data) ||
      !id(data.memberId) ||
      typeof data.invite !== 'string' ||
      !/^[0-9a-f]{64}$/.test(data.invite) ||
      typeof data.expiresInSeconds !== 'number'
    )
      throw Error()
    setMember(data.memberId)
    show({ key: data.memberId, secret: data.invite, seconds: data.expiresInSeconds })
  }
  return (
    <>
      <div className="room-row">
        <a href={'http://127.0.0.1:' + room.guestPort + '/#' + room.roomId} target="_blank" rel="noreferrer">
          Open guest table
        </a>
        <span>Local only · Share the link and code separately</span>
        <button
          onClick={() => {
            if (confirm('Disconnect all guests and close the room?'))
              void run(async () => {
                await admin(path, 'DELETE')
              })
          }}
        >
          Close room
        </button>
      </div>
      <div className="room-row">
        <select aria-label="Invitation" value={member} onChange={(e) => choose(e.target.value)}>
          <option value="">New invitation</option>
          {room.members.map((m) => (
            <option key={m.memberId} value={m.memberId}>
              {m.spec.role} · {m.memberId.slice(0, 6)} · {m.active ? 'joined' : 'pending'}{' '}
              {m.spec.owned.map((i) => names[view.combatants.findIndex((c) => c.id === i)]).join(', ')}
            </option>
          ))}
        </select>
        {member ? (
          <button
            onClick={() =>
              run(async () => {
                await admin(target, 'DELETE')
                choose('')
              })
            }
          >
            Revoke
          </button>
        ) : (
          <select
            aria-label="Guest role"
            value={spec.role}
            onChange={(e) => set({ ...empty, role: e.target.value === 'player' ? 'player' : 'spectator' })}
          >
            <option value="spectator">Spectator</option>
            <option value="player">Player</option>
          </select>
        )}
      </div>
      {code && current && !current.active && code.key === member && (
        <div className="room-row">
          <label>
            Single-use code · {code.seconds / 60} min validity{' '}
            <input
              type="password"
              autoComplete="off"
              readOnly
              value={code.secret}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code.secret)
                setCopy('Copied')
              } catch {
                setCopy('Select the code and copy manually')
              }
            }}
          >
            {copy || 'Copy code'}
          </button>
        </div>
      )}
      {member && !current ? (
        <p>Invitation unavailable. Select a new invitation.</p>
      ) : (
        <>
          <p>
            Reveal whole floors with their objects. Tokens require a revealed footprint. Ownership stays fixed
            until revoked.
          </p>
          <div className="room-row">
            {levels.map((z) => (
              <label key={z}>
                <input
                  type="checkbox"
                  checked={spec.cells.some((c) => c.z === z)}
                  onChange={(e) => {
                    const cells = spec.cells.filter((c) => c.z !== z)
                    if (e.target.checked)
                      cells.push(...map.surfaces.filter((c) => c.z === z).map(({ x, y, z }) => ({ x, y, z })))
                    const floors = new Set(cells.map((c) => c.z))
                    set({
                      ...spec,
                      cells,
                      objects: objects
                        .filter((o) =>
                          'at' in o ? floors.has(o.at.z) : floors.has(o.lower.z) && floors.has(o.upper.z),
                        )
                        .map((o) => o.id),
                    })
                  }}
                />{' '}
                Floor {z * 5} ft
              </label>
            ))}
          </div>
          <div className="room-tokens">
            {view.combatants.map((c, i) => (
              <div key={c.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={spec.tokens.includes(c.id)}
                    onChange={() => set({ ...spec, tokens: toggle(spec.tokens, c.id) })}
                  />{' '}
                  Reveal {names[i]}
                </label>
                {spec.role === 'player' && c.kind === 'player' && (
                  <label>
                    <input
                      type="checkbox"
                      disabled={!!member || room.members.some((m) => m.spec.owned.includes(c.id))}
                      checked={spec.owned.includes(c.id)}
                      onChange={() => set({ ...spec, owned: toggle(spec.owned, c.id) })}
                    />{' '}
                    Control {names[i]}
                  </label>
                )}
              </div>
            ))}
          </div>
          <button disabled={spec.role === 'player' && !spec.owned.length} onClick={() => run(save)}>
            {member ? 'Apply visibility' : 'Issue invitation'}
          </button>
        </>
      )}
    </>
  )
}
