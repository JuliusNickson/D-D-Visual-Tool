import { MAP_SCHEMA_VERSION, type MapTemplate, type SavedTemplate } from '../../../../../shared/protocol'

export type Base = Pick<SavedTemplate, 'id' | 'revision'>
export type Draft = {
  version: 1
  id: string
  sequence: number
  updated: number
  base: Base | null
  document: MapTemplate
}

export const MAX_BYTES = 2 * 1024 * 1024
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const integer = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max

function shape(v: unknown, keys: string): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
    && Object.keys(v).length === keys.split(' ').length && keys.split(' ').every(k => Object.hasOwn(v, k))
}

// Recovery can hold empty maps and unnamed work. Check data before the renderer sees it.
// Rust remains authoritative for support, collisions and save validation.
export function portable(doc: unknown): doc is MapTemplate {
  if (!shape(doc, 'mapData name schemaVersion') || doc.schemaVersion !== MAP_SCHEMA_VERSION ||
    typeof doc.name !== 'string' || [...doc.name].length > 120) return false
  const m = doc.mapData
  if (!shape(m, 'connections edges height props spawns surfaces width')) return false
  const { width, height, surfaces, edges, connections, props, spawns } = m
  if (!integer(width, 1, 40) || !integer(height, 1, 40)) return false
  const cell = (p: unknown, keys = 'x y z') => shape(p, keys) &&
    integer(p.x, 0, width - 1) && integer(p.y, 0, height - 1) && integer(p.z, -4, 8)
  const ids = new Set<string>()
  const item = (id: unknown) => {
    if (typeof id !== 'string' || !uuid.test(id) || ids.has(id)) return false
    ids.add(id)
    return true
  }
  const floors = new Set<string>()
  return Array.isArray(surfaces) && surfaces.length <= 8192 && surfaces.every((p: unknown) => {
    if (!shape(p, 'assetId x y z') || p.assetId !== 'dungeon_floor_stone' || !cell(p, 'assetId x y z')) return false
    const key = [p.x, p.y, p.z].join()
    if (floors.has(key)) return false
    floors.add(key)
    return true
  }) && Array.isArray(edges) && edges.length <= 4096 && edges.every((e: unknown) =>
    shape(e, 'at id kind side state') && item(e.id) && cell(e.at) && typeof e.side === 'string' &&
    ['positiveX','positiveY','negativeX','negativeY'].includes(e.side) &&
    ((e.kind === 'wall' && (e.state === 'intact' || e.state === 'broken')) ||
     (e.kind === 'door' && (e.state === 'open' || e.state === 'closed'))))
    && Array.isArray(connections) && connections.length <= 512 && connections.every((c: unknown) =>
      shape(c, 'id kind lower upper') && item(c.id) && cell(c.lower) && cell(c.upper) &&
      (c.kind === 'stairs' || c.kind === 'ramp'))
    && Array.isArray(props) && props.length <= 1024 && props.every((p: unknown) =>
      shape(p, 'assetId at facing id') && item(p.id) && cell(p.at) && integer(p.facing, 0, 3) &&
      (p.assetId === 'dungeon_crate' || p.assetId === 'table_placeholder'))
    && Array.isArray(spawns) && spawns.length <= 128 && spawns.every((s: unknown) =>
      shape(s, 'at facing id label') && item(s.id) && cell(s.at) && integer(s.facing, 0, 3) &&
      typeof s.label === 'string' && [...s.label].length <= 60)
    && new TextEncoder().encode(JSON.stringify(doc)).length <= MAX_BYTES
}

export function validDraft(d: unknown): d is Draft {
  return shape(d, 'base document id sequence updated version') && d.version === 1 &&
    typeof d.id === 'string' && uuid.test(d.id) && integer(d.sequence, 1, Number.MAX_SAFE_INTEGER) &&
    integer(d.updated, 1, 8640000000000000) && (d.base === null ||
      (shape(d.base, 'id revision') && typeof d.base.id === 'string' && uuid.test(d.base.id) &&
       integer(d.base.revision, 1, 2147483647))) && portable(d.document)
}

const store = 'drafts'
let database: Promise<IDBDatabase> | undefined
async function transaction(mode: IDBTransactionMode, run: (s: IDBObjectStore) => void) {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('vtt-map-recovery', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(store, { keyPath: 'id' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Recovery is blocked'))
  })
  const db = await database
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, mode)
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    run(tx.objectStore(store))
  })
}

export async function listDrafts() {
  const items: Draft[] = []
  let invalid = 0
  await transaction('readonly', s => {
    const request = s.openCursor()
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      if (validDraft(cursor.value)) items.push(cursor.value)
      else invalid++
      cursor.continue()
    }
  })
  return { items: items.sort((a, b) => b.updated - a.updated), invalid }
}

// Compare and delete in one transaction. A later edit always survives an older response.
function removeThrough(s: IDBObjectStore, id: string, sequence: number) {
  const current = s.get(id)
  current.onsuccess = () => {
    if (validDraft(current.result) && current.result.sequence <= sequence) s.delete(id)
  }
}

export function clearDraft(id: string, sequence: number) {
  return transaction('readwrite', s => removeThrough(s, id, sequence))
}

export function writeDraft(draft: Draft, restored?: Draft) {
  return transaction('readwrite', s => {
    if (!validDraft(draft)) throw new Error('Invalid recovery data')
    // Restoring starts a new editing session, even if another tab still has this map open.
    s.put(draft)
    if (restored) removeThrough(s, restored.id, restored.sequence)
  })
}
