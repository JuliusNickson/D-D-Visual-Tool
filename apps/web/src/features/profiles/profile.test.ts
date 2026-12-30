import { describe, expect, it } from 'vitest'
import { exampleProfiles } from '../../../../../shared/profiles'
import { checkedProfile, readProfile } from './profile'

describe('reusable character definitions', () => {
  const p = exampleProfiles[0]
  it('round-trips both Rust examples without sharing arrays', async () => {
    for (const original of exampleProfiles) {
      const copy = await readProfile(new Blob([JSON.stringify(original)]))
      expect(copy).toEqual(original)
      expect(copy.abilities).not.toBe(original.abilities)
    }
  })
  it('rejects private state, invalid math, paths and versions', () => {
    for (const change of [
      { currentHp: 1 }, { owner: 'someone' }, { schemaVersion: 3 }, { sizeCells: 0 }, { maxHp: 1.5 },
      { aurora: '../hero' }, { obsidian: 'file:///tmp' }, { name: ' ' }, { resistances: ['fire','fire'] },
      { modifiers: { ...p.modifiers, dex: 31 } }, { abilities: [{ ...p.abilities[0], dieSides: 3 }] },
      { abilities: Array(17).fill(p.abilities[0]) }, { speeds: { ...p.speeds, walk: -5 } },
    ]) expect(() => checkedProfile({ ...p, ...change })).toThrow()
  })
  it('rejects malformed and oversized files before opening', async () => {
    await expect(readProfile(new Blob([' '.repeat(32769)]))).rejects.toThrow(/32 KiB/)
    await expect(readProfile(new Blob([new Uint8Array([255])]))).rejects.toThrow(/UTF-8/)
  })
})
