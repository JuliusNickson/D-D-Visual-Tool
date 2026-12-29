import { MAP_SCHEMA_VERSION, type MapTemplate } from '../../../../../shared/protocol'
import { portable, MAX_BYTES } from './drafts'
import { coord, geometryIssue } from './geometry'

const sorted = <T extends { id: string }>(items: T[]) => [...items].sort((a, b) => a.id.localeCompare(b.id))

// A draft can be unfinished. A portable file must be ready to save.
export function checkedDocument(input: unknown): MapTemplate {
  if (input && typeof input === 'object' && 'schemaVersion' in input && input.schemaVersion !== MAP_SCHEMA_VERSION)
    throw new Error('Unsupported map version. Choose a version 1 map.')
  if (!portable(input)) {
    throw new Error('Invalid map format. Check required fields, map limits, unique IDs and supported assets.')
  }
  if (!input.name.trim() || /[\p{Cc}\p{Cs}]/u.test(input.name))
    throw new Error('Name the map using 1–120 printable characters.')
  const m = input.mapData
  if (!m.surfaces.length) throw new Error('Paint a floor before saving.')
  const issue = geometryIssue(m)
  if (issue) throw new Error(issue.message + (issue.at ? ' Check (' + coord(issue.at) + ').' : ''))
  return {
    schemaVersion: MAP_SCHEMA_VERSION, name: input.name.trim(),
    mapData: {
      width: m.width, height: m.height,
      surfaces: [...m.surfaces].sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x),
      edges: sorted(m.edges), connections: sorted(m.connections), props: sorted(m.props),
      spawns: sorted(m.spawns).map(s => ({ ...s, label: s.label.trim() })),
    },
  }
}

export async function readMap(file: Pick<Blob, 'size' | 'arrayBuffer'>): Promise<MapTemplate> {
  if (file.size > MAX_BYTES) throw new Error('This file exceeds the 2 MiB map limit.')
  let input: unknown
  try {
    const bytes = await file.arrayBuffer()
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new Error('Cannot read this map. Choose a valid UTF-8 JSON file.')
  }
  return checkedDocument(input)
}

export function download(doc: MapTemplate) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(checkedDocument(doc))], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'map.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
