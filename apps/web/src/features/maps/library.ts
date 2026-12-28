import { MAP_SCHEMA_VERSION, type MapTemplate, type SavedTemplate, type TemplatePage } from '../../../../../shared/protocol'

const root = '/api/v1/map-templates'
const keyName = 'vtt.dm.session'
const templateId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function sessionKey() {
  try { return sessionStorage.getItem(keyName) ?? '' } catch { return '' }
}

export function rememberKey(value: string) {
  try {
    if (value) sessionStorage.setItem(keyName, value)
    else sessionStorage.removeItem(keyName)
  } catch { /* The in-memory session still works when storage is unavailable. */ }
}

export class LibraryFailure extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function dimension(n: unknown) {
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 40
}

function metadata(v: unknown) {
  return record(v) && typeof v.id === 'string' && templateId.test(v.id)
    && typeof v.revision === 'number' && Number.isSafeInteger(v.revision) && v.revision > 0
    && typeof v.updatedAt === 'string' && Number.isFinite(Date.parse(v.updatedAt))
}

function page(v: unknown): v is TemplatePage {
  return record(v) && (v.nextCursor === null || typeof v.nextCursor === 'string')
    && Array.isArray(v.items) && v.items.length <= 50
    && v.items.every(item => record(item) && metadata(item) && typeof item.name === 'string'
      && (item.width === null || typeof item.width === 'number') && (item.height === null || typeof item.height === 'number'))
}

// Only consume the Rust-validated response from the local API, never an imported file.
function saved(v: unknown): v is SavedTemplate {
  if (!record(v) || !metadata(v) || typeof v.createdAt !== 'string' || !record(v.document)
    || v.document.schemaVersion !== MAP_SCHEMA_VERSION || typeof v.document.name !== 'string') return false
  const m = v.document.mapData
  return record(m) && dimension(m.width) && dimension(m.height)
    && [m.surfaces, m.edges, m.props, m.connections, m.spawns].every(items => Array.isArray(items) && items.every(record))
}

export function library(key: string) {
  async function send(path: string, method = 'GET', document?: MapTemplate, revision?: number) {
    const headers = new Headers({ Authorization: 'Bearer ' + key })
    if (document) headers.set('Content-Type', 'application/json')
    if (revision) headers.set('If-Match', '"' + revision + '"')
    let response: Response
    try {
      response = await fetch(root + path, { method, headers, cache: 'no-store', redirect: 'error',
        body: document && JSON.stringify(document) })
    } catch { throw new LibraryFailure(0, 'Cannot reach the local map service. Check the API and try again.') }
    if (method === 'DELETE' && response.status === 204) return null
    const data: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const message = record(data) && typeof data.message === 'string' ? data.message :
        'Library unavailable. Check that the local editor is enabled and PostgreSQL is running.'
      const issue = record(data) && Array.isArray(data.issues) ? data.issues[0] : undefined
      const detail = record(issue) && typeof issue.path === 'string' && typeof issue.problem === 'string'
        ? ' ' + issue.path + ' — ' + issue.problem.replaceAll('_', ' ') : ''
      throw new LibraryFailure(response.status, message + detail)
    }
    if (!data || (record(data) && 'revision' in data && response.headers.get('ETag') !== '"' + data.revision + '"')) {
      throw new Error('Unexpected map revision. Reload the library.')
    }
    return data
  }
  async function read(path: string, method?: string, document?: MapTemplate, revision?: number) {
    const data = await send(path, method, document, revision)
    if (!saved(data)) throw new Error('Unexpected saved map format.')
    return data
  }
  return {
    async list(cursor: string | null) {
      const data = await send(cursor ? '?cursor=' + encodeURIComponent(cursor) : '')
      if (!page(data)) throw new Error('Unexpected library format.')
      return data
    },
    async open(id: string) {
      if (!templateId.test(id)) throw new Error('Invalid map address.')
      return read('/' + id)
    },
    create: (doc: MapTemplate) => read('', 'POST', doc),
    update: (map: SavedTemplate, doc: MapTemplate) => read('/' + map.id, 'PUT', doc, map.revision),
    async remove(map: SavedTemplate) {
      if (await send('/' + map.id, 'DELETE', undefined, map.revision) !== null) throw new Error('Delete was not confirmed.')
    },
  }
}

export function stoneBoard(name: string, width: number, height: number): MapTemplate {
  if (!dimension(width) || !dimension(height)) throw new Error('Choose dimensions from 1 to 40.')
  return { name, schemaVersion: MAP_SCHEMA_VERSION, mapData: {
    width, height, edges: [], connections: [], props: [], spawns: [],
    surfaces: Array.from({ length: width * height }, (_, i) => ({
      x: i % width, y: Math.floor(i / width), z: 0, assetId: 'dungeon_floor_stone',
    })),
  } }
}
