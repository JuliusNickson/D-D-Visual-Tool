import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MapCell, SavedProfile, SavedTemplate } from '../../../../../shared/protocol'
import { LibraryFailure } from '../../services/localEditor'
import { draftCreator, validScore } from '../combat/api'
import { FloorPicker } from '../maps/FloorPicker'
import { tileName } from '../maps/floors'
import { isTavern } from '../maps/tavern'
import { Emblem } from '../profiles/Sheet'
import { levelsOf, useTileAim } from '../walks/useTileAim'
import type { SetupProps } from './Setup'
import { SkirmishBoard } from './SkirmishBoard'
import { MAX_COMBATANTS, covers, labels, localSkirmishes, openFloor, overlap, placeProfile, rejectedIndex, side,
  type Placed } from './roster'

const options = { retry: false, networkMode: 'always', gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false } as const
type Note = { tone: 'status' | 'alert'; text: string; reload?: boolean }

export function Placement({ api, stamp, refreshing, refresh, back, notice, onStart, onCombat, map, leave }: SetupProps & {
  map: SavedTemplate
  leave: () => void
}) {
  const client = useQueryClient()
  const { document } = map
  const levels = useMemo(() => levelsOf(document.mapData), [document])
  const tavern = useMemo(() => isTavern(document), [document])
  const open = useMemo(() => openFloor(document), [document])
  const tile = useTileAim(document.mapData, levels)
  const { aim } = tile
  const [placed, setPlaced] = useState<Placed[]>([])
  const [createDraft] = useState(draftCreator)
  const [scores, setScores] = useState<Record<string, string>>({})
  const [brushId, setBrushId] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [rejected, setRejected] = useState<string | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [search, setSearch] = useState('')
  const roster = useRef<HTMLHeadingElement>(null)
  const names = labels(placed)
  const nameOf = (p: Placed) => names[placed.indexOf(p)]

  const list = useInfiniteQuery({
    ...options, queryKey: ['skirmish-profiles', stamp], initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api.profiles.list(pageParam), getNextPageParam: p => p.nextCursor,
  })
  const profiles = list.data?.pages.flatMap(p => p.items) ?? []
  const shown = profiles.filter(p => p.name.toLowerCase().includes(search.trim().toLowerCase()))
  // The list has no size or speed, so read the whole profile before placing it.
  const brush = useQuery({
    ...options, queryKey: ['skirmish-profile', brushId], enabled: !!brushId,
    queryFn: () => {
      if (!brushId) throw new Error('Choose a creature.')
      return api.profiles.open(brushId)
    },
  })
  const profile = brushId ? brush.data : undefined

  const start = useMutation({
    retry: false, networkMode: 'always',
    mutationFn: async () => {
      if (onCombat) {
        const view = await createDraft(map, placed, scores)
        return () => onCombat(view)
      }
      // A restarted API issues a new session, so always ask again.
      const next = await localSkirmishes()
      if (!next) throw new Error('The local editor is disabled.')
      const view = await next.start(map, placed)
      return () => onStart(next, view)
    },
    onError: e => {
      const failure = e instanceof LibraryFailure ? e : null
      const wrong = placed[rejectedIndex(failure?.path) ?? -1]
      if (wrong) {
        setRejected(wrong.key)
        setSelected(wrong.key)
        setNote({ tone: 'alert', text: nameOf(wrong) + ' does not fit there. Something is in the way, such as a wall inside its space.' })
      } else setNote({ tone: 'alert', text: e.message, reload: failure?.status === 409 || failure?.status === 404 })
    },
  })

  const reload = useMutation({
    retry: false, networkMode: 'always',
    mutationFn: async () => {
      const next = await localSkirmishes()
      if (!next) throw new Error('The local editor is disabled.')
      const latest = await next.maps.open(map.id)
      const found = new Map<string, SavedProfile>()
      for (const id of new Set(placed.map(p => p.profileId))) {
        try { found.set(id, await next.profiles.open(id)) }
        catch (e) { if (!(e instanceof LibraryFailure && e.status === 404)) throw e }
      }
      return { next, latest, found }
    },
    onSuccess: ({ next, latest, found }) => {
      client.setQueryData(['skirmish-session'], next)
      client.setQueryData(['skirmish-map', map.id], latest)
      if (brushId) {
        const current = found.get(brushId)
        if (current) client.setQueryData(['skirmish-profile', brushId], current)
        else void brush.refetch()
      }
      const kept = placed.flatMap(p => {
        const source = found.get(p.profileId)
        return source ? [placeProfile(source, p.at, p.key)] : []
      })
      const lost = placed.length - kept.length
      setPlaced(kept)
      setRejected(null)
      setNote({ tone: 'status', text: 'Loaded the latest map and creatures.'
        + (lost ? ' Removed ' + lost + ' whose profile was deleted.' : '') })
    },
    onError: e => setNote({ tone: 'alert', text: e.message, reload: true }),
  })
  const begin = () => start.mutate(undefined, { onSuccess: finish => finish() })
  const busy = start.isPending || reload.isPending

  // A reload can shrink the floor or change a creature's size.
  const problems = new Set(placed.filter(p => p.key === rejected || !open(p)
    || placed.some(q => q !== p && overlap(p, q))).map(p => p.key))
  const scoresReady = !onCombat || placed.every(p => validScore(scores[p.key] ?? ''))
  const ready = !!placed.length && !problems.size && scoresReady && !busy

  const under = (cell: MapCell) => placed.find(p => covers(p, cell))
  function obstacle(at: MapCell): string | null {
    if (!profile) return null
    if (placed.length >= MAX_COMBATANTS) return 'The roster holds up to ' + MAX_COMBATANTS + ' creatures.'
    const space = { at, sizeCells: profile.document.sizeCells }
    if (!open(space)) return profile.document.name + ' needs clear floor under its whole space.'
    const other = placed.find(p => overlap(p, space))
    return other ? nameOf(other) + ' is in that space.' : null
  }
  function pick(cell: MapCell | null) {
    if (busy) return
    setNote(null)
    const there = cell && under(cell)
    if (!cell || there || !profile) {
      setSelected(there ? there.key : null)
      return
    }
    const reason = obstacle(cell)
    if (reason) {
      setNote({ tone: 'alert', text: reason })
      return
    }
    const next = placeProfile(profile, cell, crypto.randomUUID())
    setPlaced([...placed, next])
    setSelected(next.key)
    setRejected(null)
    setNote({ tone: 'status', text: next.name + ' placed at ' + tileName(cell, tavern) + '.' })
  }
  function remove(creature: Placed) {
    if (busy) return
    setPlaced(placed.filter(p => p !== creature))
    setSelected(null)
    setRejected(null)
    setNote({ tone: 'status', text: nameOf(creature) + ' removed.' })
    // The pressed button is about to disappear.
    roster.current?.focus()
  }
  function onKey(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return false
    const first = document.mapData.surfaces[0]
    if (tile.steer(event, { x: first.x, y: first.y, z: first.z })) return true
    if (event.key === 'Enter') {
      if (!event.repeat && aim) pick(aim)
      return true
    }
    if (event.key === 'Escape') {
      setBrushId(null)
      setSelected(null)
      return true
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      const creature = placed.find(p => p.key === selected)
      if (creature) remove(creature)
      return true
    }
    return false
  }

  const pieces = useMemo(() => {
    const names = labels(placed)
    return placed.map((p, i) => ({ id: p.key, label: names[i], kind: p.kind, at: p.at, sizeCells: p.sizeCells }))
  }, [placed])
  const there = aim && under(aim)
  const reason = aim && !there ? obstacle(aim) : null
  const size = profile?.document.sizeCells ?? 1

  let hint = profile ? 'Point at a tile to place ' + profile.document.name + '.' : 'Choose a creature, then a tile.'
  if (there) hint = nameOf(there) + ' is here. Choose it to remove it.'
  else if (aim && profile) hint = reason ?? 'Place ' + profile.document.name + ' at ' + tileName(aim, tavern) + '.'

  const discard = () => !placed.length || window.confirm('Discard the creatures you placed?')

  return <div className="map-preview skirmish">
    <header>
      <div>
        <div className="eyebrow">{onCombat ? 'COMBAT SETUP' : 'NEW SKIRMISH'} · MAP REVISION {map.revision}</div>
        <h1>{document.name}</h1>
      </div>
      {levels.length > 1 && <FloorPicker levels={levels} level={tile.level} tavern={tavern} onChange={tile.changeLevel} />}
    </header>
    <div className="walk-actions">
      {back && <button disabled={busy} onClick={() => { if (discard()) back() }}>Back to current skirmish</button>}
      <button disabled={busy} onClick={() => { if (discard()) leave() }}>Change map</button>
    </div>
    {notice && <p role="alert">{notice}</p>}
    <div className="walk-layout">
      <SkirmishBoard document={document} level={tile.level} pieces={pieces} selected={selected} problems={problems}
        aim={aim ? { at: there?.at ?? aim, sizeCells: there?.sizeCells ?? size, blocked: !!reason } : null}
        notice="Placing creatures" starts tool={{
          label: (onCombat ? 'Combat' : 'Skirmish') + ' setup. Arrows move the cursor along the grid, brackets change floor, Enter places the chosen creature or selects one, Delete removes the selected creature and Escape clears the choice.',
          hint: 'Arrows aim · [ ] floor · Enter places · Del removes · Esc clears',
          onHover: tile.onHover,
          onPick: cell => { tile.byPointer(); pick(cell) },
          onKey,
        }} />
      <div className="skirmish-side">
        <section className="walk-panel" aria-label="Saved creatures">
          <h2>Creatures</h2>
          <input type="search" aria-label="Find a creature" placeholder="Find a creature" value={search}
            onChange={e => setSearch(e.target.value)} />
          {list.isPending && <p role="status">Loading creatures…</p>}
          {list.error && <p role="alert">{list.error.message}</p>}
          {list.isSuccess && !profiles.length && <p>No saved creatures yet. <Link to="/profiles">Save one in Profiles</Link>, then refresh this list.</p>}
          {!!profiles.length && !shown.length && <p>No matching creatures.</p>}
          <ul className="skirmish-list">{shown.map(p => <li key={p.id}>
            <button aria-pressed={brushId === p.id} disabled={busy} onClick={() => setBrushId(brushId === p.id ? null : p.id)}>
              <Emblem emblem={p.emblem} /><span>{p.name}<small>{side(p.kind)}</small></span>
            </button>
          </li>)}</ul>
          <div className="walk-actions">
            {list.hasNextPage && <button disabled={list.isFetching} onClick={() => list.fetchNextPage()}>Load more</button>}
            <button disabled={refreshing || busy} onClick={refresh}>Refresh list</button>
          </div>
        </section>
        <section className="walk-panel" aria-label={onCombat ? 'Combat roster' : 'Skirmish roster'}>
          {profile && <p><strong>{profile.document.name}</strong> · {side(profile.document.kind)} · {size} × {size} · {profile.document.speeds.walk} ft</p>}
          {brushId && brush.isPending && <p role="status">Opening creature…</p>}
          {brushId && brush.error && <p role="alert">{brush.error.message}</p>}
          <p className="walk-ruler" role="status" aria-label="Placement">{hint}</p>
          <h2 ref={roster} tabIndex={-1}>Placed · {placed.length}</h2>
          {onCombat && <small>Enter whole initiative scores. For ties, the higher row goes first.</small>}
          <ul className="skirmish-list">{placed.map((p, i) => <li key={p.key} className={onCombat ? 'score-row' : undefined}>
            <button aria-pressed={selected === p.key} onClick={() => setSelected(p.key)}>
              <span>{names[i]}<small>{side(p.kind)} · {tileName(p.at, tavern)}</small>
                {problems.has(p.key) && <small className="problem">Does not fit here</small>}</span>
            </button>
            {onCombat && <div className="score-controls">
              <label>Initiative<input aria-label={'Initiative for ' + names[i]} type="number" step="1"
                min="-2147483648" max="2147483647" disabled={busy} value={scores[p.key] ?? ''}
                aria-invalid={!!scores[p.key] && !validScore(scores[p.key])}
                onChange={e => setScores({ ...scores, [p.key]: e.target.value })} /></label>
              <button aria-label={'Move ' + names[i] + ' earlier'} disabled={busy || i === 0} onClick={() => {
                const next = placed.slice()
                next.splice(i, 1)
                next.splice(i - 1, 0, p)
                setPlaced(next)
              }}>↑ Earlier</button>
            </div>}
            <button aria-label={'Remove ' + names[i]} disabled={busy} onClick={() => remove(p)}>Remove</button>
          </li>)}</ul>
          <p role="status" aria-label="Setup result">{note?.tone === 'status' && note.text}</p>
          {note?.tone === 'alert' && <p role="alert">{note.text}</p>}
          <div className="walk-actions">
            {note?.reload && <button disabled={busy} onClick={() => reload.mutate()}>{reload.isPending ? 'Reloading…' : 'Reload and keep placements'}</button>}
            {onCombat && !scoresReady && <small>Each creature needs a whole initiative score.</small>}
            {onCombat ? <button className="gold" disabled={!ready} onClick={begin}>
              {start.isPending ? 'Saving…' : 'Save combat draft'}
            </button> : <button className="gold" aria-disabled={!ready} onClick={() => {
              if (ready && (!back || window.confirm('Start this skirmish? It replaces the current one in every tab.'))) begin()
            }}>{start.isPending ? 'Starting…' : 'Start skirmish'}</button>}
          </div>
          {!back && !onCombat && <small>Starting replaces a skirmish that is open in another tab.</small>}
        </section>
      </div>
    </div>
  </div>
}
