import type { MapTemplate } from '../../../../../shared/protocol'
import { anchor, coord, directions, facingOf, kindOf, type Item } from './geometry'

// This is only a navigation shortcut. Access always requires the live editor session.
const key = 'vtt.lastTestEncounter'
export function rememberEncounter(id: string) {
  try { sessionStorage.setItem(key, id) } catch { /* The viewer URL works without storage. */ }
}
export function lastEncounter() {
  try {
    const id = sessionStorage.getItem(key)
    return id && /^[0-9a-f-]{36}$/.test(id) ? id : null
  } catch { return null }
}

function describe(item: Item) {
  const state = 'side' in item ? ' · ' + item.state : 'label' in item ? ' · ' + item.label : ''
  return kindOf(item) + ' (' + coord(anchor(item)) + ') · ' + directions[facingOf(item)] + state
}

function contents(doc: MapTemplate) {
  const m = doc.mapData
  const rows = new Map<string, string>([['name', doc.name], ['size', m.width + ' × ' + m.height]])
  for (const s of m.surfaces) rows.set(coord(s), 'Floor (' + coord(s) + ')')
  for (const item of [...m.edges, ...m.connections, ...m.props, ...m.spawns]) rows.set(item.id, describe(item))
  return rows
}

// Match objects by stable ID and floors by position. Reordering a JSON array is not an edit.
export function changes(before: MapTemplate, after: MapTemplate) {
  const frozen = contents(before)
  const current = contents(after)
  const rows = []
  for (const id of new Set([...frozen.keys(), ...current.keys()])) {
    const from = frozen.get(id)
    const to = current.get(id)
    if (from !== to) rows.push({ id, from, to })
  }
  return rows
}
