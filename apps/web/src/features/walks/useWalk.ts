import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MapCell, WalkPoint, WalkView } from '../../../../../shared/protocol'
import { LibraryFailure, uuid } from '../../services/localEditor'
import { cellKey, costTo, localWalks } from './walks'

const options = { retry: false, networkMode: 'always', gcTime: 0, staleTime: Infinity, refetchOnWindowFocus: false } as const
const status = (e: unknown) => e instanceof LibraryFailure ? e.status : undefined

// Reloading the tab reopens its walk. It never starts one.
const shortcut = 'vtt.walk'
function remembered() {
  try {
    const id = sessionStorage.getItem(shortcut)
    return id && uuid.test(id) ? id : null
  } catch { return null }
}

export type Note = { tone: 'status' | 'alert'; text: string }
/** A confirmed position, with the route that led there only when an accepted move confirmed it. */
type Confirmed = { view: WalkView; path?: WalkPoint[] }

/** Server state for one walk. `target` is the tile to measure, `asked` when the DM chose it. */
export function useWalk(aim: (view: WalkView) => { target: MapCell | null; asked: boolean }, place: (cell: MapCell) => string) {
  const client = useQueryClient()
  const [id, setId] = useState(remembered)
  const [note, setNote] = useState<Note | null>(null)
  const sending = useRef(false)

  const session = useQuery({ ...options, queryKey: ['walk-session'], queryFn: localWalks })
  const api = session.data
  const current = useQuery({
    ...options, queryKey: ['walk', id], enabled: !!api && !!id,
    queryFn: async (): Promise<Confirmed> => {
      if (!api || !id) throw new Error('Start a walk first.')
      return { view: await api.read(id) }
    },
  })
  const view = current.data?.view

  // The key carries walk, revision and destination, so a late reply can never fill another ruler.
  const { target, asked } = view ? aim(view) : { target: null, asked: false }
  const listed = !!view && !!target && costTo(view, target) !== undefined
  const preview = useQuery({
    ...options, gcTime: 60_000, queryKey: ['walk-preview', view?.id, view?.revision, target && cellKey(target)],
    enabled: !!api && !!view && !!target && (listed || asked),
    queryFn: () => {
      if (!api || !view || !target) throw new Error('Choose a destination.')
      return api.preview(view, target)
    },
  })

  const start = useMutation({
    ...{ retry: false, networkMode: 'always' } as const,
    mutationFn: async () => {
      // A restarted API issues a new session, so always ask again.
      const next = await localWalks()
      if (!next) throw new Error('The local editor is disabled.')
      return { next, view: await next.start() }
    },
    onSuccess: ({ next, view }) => {
      client.setQueryData(['walk-session'], next)
      client.setQueryData<Confirmed>(['walk', view.id], { view })
      setId(view.id)
      move.reset()
      setNote({ tone: 'status', text: 'Walk started at ' + place(view.position) + '. ' + view.remainingFeet + ' ft left.' })
      try { sessionStorage.setItem(shortcut, view.id) } catch { /* Optional tab shortcut. */ }
    },
    onError: e => setNote({ tone: 'alert', text: e.message }),
  })

  const move = useMutation({
    ...{ retry: false, networkMode: 'always' } as const,
    mutationFn: async ({ view, to }: { view: WalkView; to: MapCell }): Promise<Confirmed & { note: Note }> => {
      if (!api) throw new Error('Reconnect to the local API.')
      try {
        const { view: next, path } = await api.move(view, to)
        return { view: next, path, note: { tone: 'status', text: 'Moved ' + (view.remainingFeet - next.remainingFeet) + ' ft to '
          + place(to) + '. ' + next.remainingFeet + ' ft left.' } }
      } catch (e) {
        if (status(e) === 422 || status(e) === 404) throw e
        // Stale, dropped or unreadable reply. Read the truth before anyone retries.
        const latest = await api.read(view.id)
        const where = 'The walker is at ' + place(latest.position) + ' with ' + latest.remainingFeet + ' ft left.'
        if (latest.revision === view.revision)
          return { view: latest, note: { tone: 'alert', text: 'The move was not confirmed and no movement was spent. ' + where } }
        return { view: latest, note: { tone: 'alert', text: (status(e) === 412
          ? 'This move was rejected because the walker had already moved. ' : 'The reply was lost. ') + where } }
      }
    },
    onSuccess: ({ view, path, note }) => {
      client.setQueryData<Confirmed>(['walk', view.id], { view, path })
      setNote(note)
    },
    onError: e => setNote({ tone: 'alert', text: status(e) === 422 ? 'Move rejected. ' + e.message : e.message }),
    onSettled: () => { sending.current = false },
  })

  const { refetch } = current
  const stale = status(preview.error) === 412 && !move.isPending
  useEffect(() => {
    if (!stale) return
    setNote({ tone: 'alert', text: 'The walker moved in another tab. Showing the latest position.' })
    void refetch()
  }, [stale, refetch])

  const expired = [current.error, preview.error, move.error].some(e => status(e) === 404)
  // After a failed read the shown position may be old. Keep it visible but do not spend from it.
  const unsure = current.isError || (move.isError && status(move.error) !== 422)
  const busy = start.isPending || move.isPending || current.isFetching
  const path = preview.data?.path
  // Kept with the position, so a pending or rejected second move cannot cut a walk short. Recovered positions snap.
  const accepted = current.data?.path
  const travelled = useMemo(() => accepted?.map(p => p.cell) ?? [], [accepted])

  return {
    session, view, busy, expired, unsure, note, path, travelled,
    opening: !!id && current.isPending && !session.isError && api !== null,
    readError: current.error,
    moving: move.isPending,
    routeError: expired || stale ? null : preview.error,
    clearNote: () => setNote(null),
    start: () => start.mutate(),
    refresh: () => {
      move.reset()
      setNote(null)
      void refetch()
    },
    /** Sends once, and only for a route the server has already measured at this revision. */
    confirm: (to: MapCell) => {
      if (!view || !path || busy || unsure || expired || sending.current) return
      sending.current = true
      move.mutate({ view, to })
    },
  }
}
