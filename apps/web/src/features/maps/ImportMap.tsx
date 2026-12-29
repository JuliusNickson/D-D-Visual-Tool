import { useState } from 'react'
import type { MapTemplate } from '../../../../../shared/protocol'
import { readMap } from './portable'

export function ImportMap({ start }: { start: (doc: MapTemplate) => void }) {
  const [ready, setReady] = useState<MapTemplate>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function review(file?: File) {
    setReady(undefined)
    setError('')
    if (!file) return
    setBusy(true)
    try { setReady(await readMap(file)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Cannot read this file.') }
    finally { setBusy(false) }
  }
  const map = ready?.mapData
  return <section className="library" aria-label="Import map">
    <h2>Import a map</h2>
    <p>Choose a version 1 map up to 2 MiB. The file stays on this device until you save a new map.</p>
    <label>Map file<input type="file" accept=".json,application/json" disabled={busy}
      onChange={event => review(event.currentTarget.files?.[0])} /></label>
    {busy && <p role="status">Checking the map…</p>}
    {error && <p role="alert">{error}</p>}
    {ready && map && <div className="library-actions">
      <div role="status">
        <strong>{ready.name}</strong>
        <small>{map.width} × {map.height} · {map.surfaces.length} surfaces · {map.edges.length} edges · {map.connections.length} slopes · {map.props.length} props · {map.spawns.length} starts</small>
      </div>
      <button className="gold" onClick={() => start(ready)}>Open unsaved copy</button>
    </div>}
  </section>
}
