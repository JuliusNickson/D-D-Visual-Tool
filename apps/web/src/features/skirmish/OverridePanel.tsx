import { useState, type RefObject } from 'react'
import type { MapCell, OverrideChange } from '../../../../../shared/protocol'
import { MAX_FEET, MAX_REASON } from './roster'

/** One logged exception for one creature. The caller owns the chosen tile and sends the request. */
export function OverridePanel({ name, kind, onKind, remaining, place, reasonRef, ready, sending, onSubmit }: {
  name: string
  kind: OverrideChange['kind']
  onKind: (kind: OverrideChange['kind']) => void
  remaining: number
  place: { at: MapCell; text: string; blocked: boolean } | null
  reasonRef: RefObject<HTMLInputElement | null>
  /** False while another request runs or the shown state may be old. */
  ready: boolean
  sending: boolean
  onSubmit: (change: OverrideChange, reason: string) => void
}) {
  const [feet, setFeet] = useState(String(remaining))
  const [reason, setReason] = useState('')
  const remainingFeet = /^\d{1,4}$/.test(feet.trim()) ? Number(feet) : NaN
  const valid = remainingFeet <= MAX_FEET && remainingFeet !== remaining
  const change: OverrideChange | null = kind === 'place'
    ? place && !place.blocked ? { kind, at: place.at } : null
    : valid ? { kind, remainingFeet } : null
  // The button says what is still missing.
  const label = sending ? 'Saving…'
    : !change ? kind === 'place' ? 'Choose a free tile' : 'Enter a new amount'
      : !reason.trim() ? 'Give a reason'
        : change.kind === 'place' ? 'Place at ' + place?.text : 'Set to ' + remainingFeet + ' ft'
  const able = !!change && !!reason.trim() && ready
  return <form className="skirmish-override" aria-label={'DM override for ' + name} onSubmit={event => {
    event.preventDefault()
    if (able) onSubmit(change, reason.trim())
  }}>
    <fieldset>
      <legend>Change</legend>
      <label><input type="radio" name="override" checked={kind === 'place'} onChange={() => onKind('place')} />Position</label>
      <label><input type="radio" name="override" checked={kind === 'movement'} onChange={() => onKind('movement')} />Movement left</label>
    </fieldset>
    {kind === 'movement' && <label>Feet left, 0–{MAX_FEET}
      <input inputMode="numeric" value={feet} onChange={event => setFeet(event.target.value)} /></label>}
    {kind === 'movement' && <small>This sets walking only. Flight stays the same.</small>}
    <label>Reason, kept in the log
      <input ref={reasonRef} required maxLength={MAX_REASON} value={reason} placeholder="Pushed off the balcony"
        onChange={event => setReason(event.target.value)} /></label>
    <button className="gold" aria-disabled={!able}>{label}</button>
  </form>
}
