import { describe, expect, it, vi } from 'vitest'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import { stoneBoard } from './library'
import { checkedDocument, readMap } from './portable'
import { MAX_BYTES, portable } from './drafts'

describe('portable map files', () => {
  it('normalizes a tavern without mutating the input or losing object identities', async () => {
    const doc = structuredClone(lanternTavern)
    doc.name = '  Taverna 🕯  '
    doc.mapData.surfaces.reverse()
    doc.mapData.edges.reverse()
    doc.mapData.spawns[0].label = '  Guest  '
    const original = structuredClone(doc)
    const clean = checkedDocument(doc)
    expect(clean.name).toBe('Taverna 🕯')
    expect(clean.mapData.spawns.some(p => p.label === 'Guest')).toBe(true)
    expect(clean.mapData.edges.map(e => e.id)).toEqual(doc.mapData.edges.map(e => e.id).sort())
    expect(clean.mapData.surfaces[0]).toMatchObject({ z: 0, x: 0, y: 0 })
    expect(clean.mapData.surfaces.at(-1)).toMatchObject({ z: 2, x: 10, y: 4 })
    expect(await readMap(new Blob([JSON.stringify(clean)]))).toEqual(clean)
    expect(doc).toEqual(original)
  })
  it('bounds the raw file before reading bytes and allows exactly 2 MiB', async () => {
    const arrayBuffer = vi.fn()
    await expect(readMap({ size: MAX_BYTES + 1, arrayBuffer })).rejects.toThrow(/2 MiB/)
    expect(arrayBuffer).not.toHaveBeenCalled()
    const doc = stoneBoard('Inn', 1, 1)
    expect(await readMap(new Blob([JSON.stringify(doc).padEnd(MAX_BYTES)]))).toEqual(doc)
  })
  it('rejects bad bytes, syntax, server fields and invalid versions', async () => {
    for (const bytes of [new Uint8Array([255]), '{', ''])
      await expect(readMap(new Blob([bytes]))).rejects.toThrow(/UTF-8 JSON/)
    expect(() => checkedDocument({ ...lanternTavern, revision: 1 })).toThrow(/format/)
    expect(() => checkedDocument({ ...lanternTavern, schemaVersion: 999 })).toThrow(/version/)
  })
  it('rejects unknown assets, duplicate identities, invalid geometry and oversized lists', () => {
    const m = lanternTavern.mapData
    for (const change of [
      { props: [{ ...m.props[0], assetId: 'https://example.invalid/file.glb' }] },
      { spawns: [{ ...m.spawns[0], id: m.edges[0].id }] },
      { spawns: Array(129).fill(m.spawns[0]) },
      { surfaces: [...m.surfaces, m.surfaces[0]] },
      { edges: [{ ...m.edges[0], at: { x: -1, y: 0, z: 0 } }] },
      { spawns: [{ ...m.spawns[0], label: '\ud800' }] },
    ]) expect(() => checkedDocument({ ...lanternTavern, mapData: { ...m, ...change } })).toThrow()
    const mapData = { ...m, surfaces: m.surfaces.filter(s => s.z !== 1) }
    expect(() => checkedDocument({ ...lanternTavern, mapData })).toThrow(/landing.*8,6,1/)
  })
  it('preserves unfinished recovery documents without letting them become files', () => {
    const draft = stoneBoard('', 3, 2)
    expect(portable(draft)).toBe(true)
    expect(() => checkedDocument(draft)).toThrow(/Name/)
    draft.name = 'Room'
    draft.mapData.surfaces = []
    expect(portable(draft)).toBe(true)
    expect(() => checkedDocument(draft)).toThrow(/floor/)
    expect(() => checkedDocument({ ...lanternTavern, name: 'Inn\n' })).toThrow(/printable/)
  })
})
