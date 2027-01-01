import { lanternTavern } from '../../../../../shared/lantern-tavern'
import { exampleProfiles } from '../../../../../shared/profiles'
import type { CharacterProfile, CombatView, MapCell, SavedProfile, SavedTemplate } from '../../../../../shared/protocol'
import { command, draftCreator } from '../combat/api'
import { placeProfile, type SkirmishApi } from '../skirmish/roster'

export const DEBUG_MAP = 'Debug tavern'
export const DEBUG_SCOUT = 'Debug scout'
export const DEBUG_LOOKOUT = 'Debug lookout'
export const DEBUG_HOUND = 'Debug hound'

const at = (x: number, y: number, z = 0): MapCell => ({ x, y, z })

/** Fixed tavern squares that sit beside the south door, on the balcony and on open ground. */
export const debugParty: { name: string; at: MapCell; initiative: number }[] = [
  { name: DEBUG_SCOUT, at: at(5, 9), initiative: 18 },
  { name: DEBUG_LOOKOUT, at: at(9, 3, 2), initiative: 12 },
  { name: DEBUG_HOUND, at: at(1, 7), initiative: 8 },
]

const scout = (): CharacterProfile => ({
  ...exampleProfiles[0], name: DEBUG_SCOUT, speeds: { ...exampleProfiles[0].speeds, fly: 40 },
})
const lookout = (): CharacterProfile => ({
  ...exampleProfiles[0], name: DEBUG_LOOKOUT, emblem: 'serpent', speeds: { ...exampleProfiles[0].speeds, fly: 30 },
})
const hound = (): CharacterProfile => ({ ...exampleProfiles[1], name: DEBUG_HOUND })

async function namedMap(api: SkirmishApi): Promise<SavedTemplate> {
  let cursor: string | null = null
  do {
    const page = await api.maps.list(cursor)
    const found = page.items.find(item => item.name === DEBUG_MAP)
    if (found) return api.maps.open(found.id)
    cursor = page.nextCursor
  } while (cursor)
  return api.maps.create({ ...lanternTavern, name: DEBUG_MAP })
}

async function namedProfile(api: SkirmishApi, document: CharacterProfile): Promise<SavedProfile> {
  let cursor: string | null = null
  do {
    const page = await api.profiles.list(cursor)
    const found = page.items.find(item => item.name === document.name)
    if (found) return api.profiles.open(found.id)
    cursor = page.nextCursor
  } while (cursor)
  return api.profiles.save(document)
}

/** Reuses the debug library items when they exist, then starts one active fight. */
export async function startDebugFight(api: SkirmishApi): Promise<CombatView> {
  const map = await namedMap(api)
  const profiles = await Promise.all([scout(), lookout(), hound()].map(document => namedProfile(api, document)))
  const placed = debugParty.map((spot, i) => placeProfile(profiles[i], spot.at, spot.name))
  const scores = Object.fromEntries(placed.map((creature, i) => [creature.key, String(debugParty[i].initiative)]))
  const draft = await draftCreator()(map, placed, scores)
  return (await command(draft, { kind: 'start' })).view
}
