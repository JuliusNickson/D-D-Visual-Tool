import { describe, expect, it } from 'vitest'
import manifest from '../../../../assets/generated/starter-kit/manifest.json' with { type: 'json' }
import { STARTER_ASSET_FILES, starterAssetPath, starterAssetUrl, type StarterAssetId } from './starterAssets'

describe('starter kit catalog', () => {
  it('serves every manifest asset from the starter-kit path', () => {
    const ids = manifest.assets.map((asset) => asset.id).sort()
    expect(Object.keys(STARTER_ASSET_FILES).sort()).toEqual(ids)
    for (const asset of manifest.assets) {
      expect(starterAssetUrl(asset.id as StarterAssetId)).toBe(`/assets/starter-kit/${asset.file}`)
    }
  })

  it('rejects path traversal in asset file names', () => {
    expect(starterAssetPath('dungeon_floor_stone.glb')).toBe('/assets/starter-kit/dungeon_floor_stone.glb')
    expect(() => starterAssetPath('../secret.glb')).toThrow(/Invalid starter asset file/)
    expect(() => starterAssetPath('dungeon_floor_stone.glb/../../.env')).toThrow(/Invalid starter asset file/)
  })
})
