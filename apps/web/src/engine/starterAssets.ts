export const STARTER_ASSET_FILES = {
  dungeon_floor_stone: 'dungeon_floor_stone.glb',
  dungeon_wall_intact: 'dungeon_wall_intact.glb',
  dungeon_wall_broken: 'dungeon_wall_broken.glb',
  dungeon_door_closed: 'dungeon_door_closed.glb',
  dungeon_door_open: 'dungeon_door_open.glb',
  dungeon_stairs_up: 'dungeon_stairs_up.glb',
  dungeon_crate: 'dungeon_crate.glb',
  token_base_generic: 'token_base_generic.glb',
} as const

export type StarterAssetId = keyof typeof STARTER_ASSET_FILES

const SAFE_FILE = /^[a-z0-9_]+\.glb$/

export function starterAssetPath(fileName: string): string {
  if (!SAFE_FILE.test(fileName)) throw new Error(`Invalid starter asset file: ${fileName}`)
  return `/assets/starter-kit/${fileName}`
}

export function starterAssetUrl(id: StarterAssetId): string {
  return starterAssetPath(STARTER_ASSET_FILES[id])
}
