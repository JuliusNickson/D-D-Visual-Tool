import { useLayoutEffect, useRef, useState } from 'react'
import type { MapTemplate } from '../../../../../shared/protocol'
import { clearDraft, writeDraft, type Base, type Draft } from './drafts'

export function useRecovery(document: MapTemplate, dirty: boolean, base: Base | null, restored?: Draft) {
  const [id] = useState(() => crypto.randomUUID())
  const sequence = useRef(0)
  const pending = useRef<(() => void) | null>(null)
  const [status, setStatus] = useState('')
  const source = useRef(restored)
  // Flush on navigation as well as pagehide. Obsolete timers never enqueue writes.
  useLayoutEffect(() => {
    const flush = () => pending.current?.()
    window.addEventListener('pagehide', flush)
    return () => { window.removeEventListener('pagehide', flush); flush() }
  }, [])
  useLayoutEffect(() => {
    const seq = ++sequence.current
    pending.current = null
    function report(text: string) {
      if (sequence.current === seq) setStatus(text)
    }
    function failed() { report('Local recovery unavailable. Save manually or export a copy.') }
    if (!dirty) {
      if (seq > 1) clearDraft(id, seq).then(() => report(''), failed)
      return
    }
    const draft: Draft = { version: 1, id, base, sequence: seq, updated: Date.now(), document }
    report('Saving draft…')
    const write = () => {
      if (pending.current !== write) return
      pending.current = null
      writeDraft(draft, source.current).then(() => {
        source.current = undefined
        report('Draft saved locally')
      }, failed)
    }
    pending.current = write
    const timer = window.setTimeout(write, 120)
    return () => window.clearTimeout(timer)
  }, [id, base, document, dirty])

  async function discard() {
    pending.current = null
    const seq = ++sequence.current
    await clearDraft(id, seq)
    if (source.current) await clearDraft(source.current.id, source.current.sequence)
  }
  return { status, discard }
}
