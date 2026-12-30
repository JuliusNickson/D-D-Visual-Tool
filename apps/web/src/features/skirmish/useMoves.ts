import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { CombatantView, MapCell, OverrideChange, SkirmishView } from '../../../../../shared/protocol'
import { LibraryFailure } from '../../services/localEditor'
import { coord } from '../maps/geometry'
import { stopCost, type SkirmishApi } from './roster'

const options = { retry: false, networkMode: 'always', gcTime: 60_000, staleTime: Infinity, refetchOnWindowFocus: false } as const
const status = (e: unknown) => e instanceof LibraryFailure ? e.status : undefined

export type Note = { tone: 'status' | 'alert'; text: string }
/** Confirmed state, with the route each creature walked to get there. Recovered positions have none. */
export type Confirmed = { view: SkirmishView; routes: Readonly<Record<string, readonly MapCell[]>> }

type Attempt = {
  kind: 'move' | 'override'
  mover: CombatantView
  send: () => Promise<{ next: Confirmed; text: string }>
}

/** Range, route, moves and DM overrides for the selected creature. `target` is the tile to measure. */
export function useMoves({ api, confirmed, mover, target, refreshing, refreshFailed, refresh, onConfirm, onEnd, describe }: {
  api: SkirmishApi
  confirmed: Confirmed
  mover?: CombatantView
  target: MapCell | null
  refreshing: boolean
  refreshFailed: boolean
  /** Must keep its identity between renders, like `onEnd`. */
  refresh: (id: string) => void
  onConfirm: (next: Confirmed) => void
  onEnd: (id: string) => void
  describe: (creature: CombatantView) => string
}) {
  const { view, routes } = confirmed
  const [note, setNote] = useState<Note | null>(null)
  const sending = useRef(false)

  // Keys carry the revision, creature and destination, so a late reply can never fill another ruler.
  const range = useQuery({
    ...options, queryKey: ['skirmish-range', view.id, view.revision, mover?.id], enabled: !!mover,
    queryFn: () => {
      if (!mover) throw new Error('Choose a creature first.')
      return api.range(view, mover.id)
    },
  })
  const reach = mover ? range.data : undefined
  const cost = reach && target ? stopCost(reach, target) : undefined
  const preview = useQuery({
    ...options, queryKey: ['skirmish-route', view.id, view.revision, mover?.id, target && coord(target)],
    enabled: cost !== undefined,
    queryFn: () => {
      if (!mover || !reach || !target) throw new Error('Choose a destination.')
      return api.preview(view, reach, mover.id, target)
    },
  })
  const path = cost === undefined ? undefined : preview.data

  const move = useMutation({
    retry: false, networkMode: 'always',
    mutationFn: async ({ kind, mover, send }: Attempt): Promise<{ next: Confirmed; note: Note }> => {
      const after = ({ view }: Confirmed) => {
        const now = view.combatants.find(c => c.id === mover.id)
        return now ? ' ' + describe(now) : ''
      }
      try {
        const { next, text } = await send()
        return { next, note: { tone: 'status', text: text + after(next) } }
      } catch (e) {
        if (status(e) === 422 || status(e) === 404) throw e
        // Stale, dropped or unreadable reply. Read the truth before anyone retries.
        const next: Confirmed = { view: await api.read(view.id), routes: {} }
        const text = next.view.revision === view.revision
          ? 'The ' + kind + ' was not confirmed and ' + (kind === 'move' ? 'no movement was spent.' : 'nothing changed.')
          : status(e) === 412 ? 'This ' + kind + ' was rejected because the skirmish had already changed.' : 'The reply was lost.'
        return { next, note: { tone: 'alert', text: text + after(next) } }
      }
    },
    onSuccess: ({ next, note }) => {
      onConfirm(next)
      setNote(note)
    },
    onError: (e, { kind }) => setNote({ tone: 'alert',
      text: status(e) === 422 ? (kind === 'move' ? 'Move' : 'Override') + ' rejected. ' + e.message : e.message }),
    onSettled: () => { sending.current = false },
  })

  const { reset } = move
  const failures = [range.error, preview.error, move.error]
  const ended = failures.some(e => status(e) === 404)
  useEffect(() => { if (ended) onEnd(view.id) }, [ended, onEnd, view.id])

  const stale = !move.isPending && [range.error, preview.error].some(e => status(e) === 412)
  useEffect(() => {
    if (!stale) return
    setNote({ tone: 'alert', text: 'The skirmish changed in another tab. Showing the latest positions.' })
    reset()
    refresh(view.id)
  }, [stale, refresh, reset, view.id])

  // After a failed read the shown positions may be old. Keep them visible but do not spend from them.
  const unsure = refreshFailed || (move.isError && status(move.error) !== 422)
  const busy = refreshing || move.isPending
  const settled = !busy && !unsure && !stale
  const ready = !!path && settled

  return {
    range: reach, cost, path, note, busy, ready, settled,
    moving: move.isPending,
    loading: !!mover && range.isPending,
    error: stale || ended ? null : range.error ?? preview.error,
    clearNote: () => setNote(null),
    refresh: () => {
      reset()
      setNote(null)
      refresh(view.id)
      // Failed reads keep their key when nothing changed on the server.
      if (range.isError) void range.refetch()
      if (preview.isError) void preview.refetch()
    },
    /** Sends once, and only for a route the server has already measured at this revision. */
    confirm: () => {
      if (!ready || !mover || !reach || !target || sending.current) return
      sending.current = true
      move.mutate({ kind: 'move', mover, send: async () => {
        const { revision, path, combatants } = await api.move(view, reach, mover.id, target)
        return { next: { view: { ...view, revision, combatants }, routes: { ...routes, [mover.id]: path.map(p => p.cell) } },
          text: 'Moved ' + path[path.length - 1].costFeet + ' ft.' }
      } })
    },
    /** Sets the rules aside once. `onDone` runs only when the server accepted it. */
    override: (change: OverrideChange, reason: string, onDone: () => void) => {
      if (!settled || !mover || sending.current) return
      sending.current = true
      move.mutate({ kind: 'override', mover, send: async () => {
        const { revision, entry, combatants } = await api.override(view, mover.id, change, reason)
        // Nobody walked, so the creature appears at its new place.
        return { next: { view: { ...view, revision, combatants, overrides: [...view.overrides, entry] },
          routes: { ...routes, [mover.id]: [] } },
          text: 'Override logged.' }
      } }, { onSuccess: ({ note }) => { if (note.tone === 'status') onDone() } })
    },
  }
}
