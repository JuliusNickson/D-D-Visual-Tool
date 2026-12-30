import { localEditor, record, uuid as templateId } from '../../services/localEditor'
export { LibraryFailure } from '../../services/localEditor'
import { checkedDocument } from './portable'
import { MAP_SCHEMA_VERSION, type MapTemplate, type SavedTemplate, type TemplatePage,
  type EncounterSource, type TestEncounter } from '../../../../../shared/protocol'

export type Api = NonNullable<Awaited<ReturnType<typeof localLibrary>>>

const root = '/api/v1/map-templates'
const tests = '/api/v1/test-encounters/'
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

function saved(v: unknown): v is SavedTemplate {
  if (!record(v) || !metadata(v) || typeof v.createdAt !== 'string' || !Number.isFinite(Date.parse(v.createdAt))) return false
  try { checkedDocument(v.document); return true } catch { return false }
}

function source(v: unknown): v is EncounterSource {
  return record(v) && typeof v.id === 'string' && templateId.test(v.id)
    && typeof v.templateId === 'string' && templateId.test(v.templateId)
    && typeof v.sourceRevision === 'number' && Number.isSafeInteger(v.sourceRevision) && v.sourceRevision > 0
}

export async function localLibrary() {
  const request = await localEditor()
  if (!request) return null
  const send = request
  async function read(path: string, method?: string, document?: MapTemplate, revision?: number) {
    const data = await send(root + path, method, document, revision)
    if (!saved(data)) throw new Error('Unexpected saved map format.')
    return data
  }
  return {
    async list(cursor: string | null) {
      const data = await send(root + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''))
      if (!page(data)) throw new Error('Unexpected library format.')
      return data
    },
    async open(id: string) {
      if (!templateId.test(id)) throw new Error('Invalid map address.')
      return read('/' + id)
    },
    create: (doc: MapTemplate) => read('', 'POST', doc),
    update: (map: Pick<SavedTemplate, 'id' | 'revision'>, doc: MapTemplate) => read('/' + map.id, 'PUT', doc, map.revision),
    async capture(map: SavedTemplate) {
      if (!templateId.test(map.id)) throw new Error('Invalid map address.')
      const data = await send(root + '/' + map.id + '/test-encounters', 'POST', { expectedRevision: map.revision })
      if (!source(data) || data.templateId !== map.id || data.sourceRevision !== map.revision)
        throw new Error('Unexpected encounter source. Reload the map.')
      return data
    },
    async encounter(id: string): Promise<TestEncounter> {
      if (!templateId.test(id)) throw new Error('Invalid test encounter address.')
      const data = await send(tests + id)
      if (!record(data) || !source(data.source) || data.source.id !== id)
        throw new Error('Unexpected test encounter. Check the address.')
      return { source: data.source, document: checkedDocument(data.document) }
    },
    async remove(map: SavedTemplate) {
      if (await send(root + '/' + map.id, 'DELETE', undefined, map.revision) !== null) throw new Error('Delete was not confirmed.')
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
