import { localEditor, record, uuid } from '../../services/localEditor'
import type { CharacterProfile, ProfilePage, ProfileSummary, SavedProfile, StartPractice, PracticeDamage, PracticeView } from '../../../../../shared/protocol'
import { checkedProfile, emblems, kinds } from './profile'

const root = '/api/v1/profiles'
const id = (v: unknown): v is string => typeof v === 'string' && uuid.test(v)
const revision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1

function summary(v: unknown): v is ProfileSummary {
  return record(v) && id(v.id) && revision(v.revision) && typeof v.name === 'string'
    && kinds.some(k => k === v.kind) && emblems.some(e => e === v.emblem)
}

function saved(v: unknown, expected?: string): SavedProfile {
  if (!record(v) || !id(v.id) || (expected && v.id !== expected) || v.owner !== 'localDm' || !revision(v.revision))
    throw new Error('Unexpected profile response. Refresh the library.')
  return { id: v.id, owner: v.owner, revision: v.revision, document: checkedProfile(v.document) }
}

export function checkedPractice(v: unknown, sourceId: string, practiceId?: string): PracticeView {
  if (!record(v) || !id(v.id) || (practiceId && v.id !== practiceId) || !revision(v.revision)
    || !id(v.profileId) || v.profileId !== sourceId || !revision(v.profileRevision)
    || typeof v.name !== 'string' || !v.name.trim() || [...v.name].length > 80
    || !revision(v.maxHp) || v.maxHp > 99999 || !Array.isArray(v.fighters) || v.fighters.length !== 2)
    throw new Error('Unexpected practice session.')
  const emblem = emblems.find(e => e === v.emblem)
  const maxHp = v.maxHp
  function fighter(row: unknown) {
    if (!record(row) || !id(row.id) || typeof row.currentHp !== 'number' || !Number.isInteger(row.currentHp)
      || row.currentHp < 0 || row.currentHp > maxHp) throw new Error('Invalid combatant.')
    return { id:row.id, currentHp:row.currentHp }
  }
  const a = fighter(v.fighters[0])
  const b = fighter(v.fighters[1])
  if (!emblem || a.id === b.id) throw new Error('Invalid practice pair.')
  return { id:v.id, revision:v.revision, profileId:v.profileId, profileRevision:v.profileRevision,
    name:v.name, emblem, maxHp, fighters:[a,b] }
}

export async function profileLibrary() {
  const send = await localEditor()
  if (!send) return null
  return {
    async list(cursor: string | null): Promise<ProfilePage> {
      const v = await send(root + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''))
      if (!record(v) || !Array.isArray(v.items) || v.items.length > 50 || !v.items.every(summary)
        || !(v.nextCursor === null || id(v.nextCursor))) throw new Error('Unexpected profile list.')
      return { items: v.items, nextCursor: v.nextCursor }
    },
    async open(key: string) {
      if (!id(key)) throw new Error('Invalid profile address.')
      return saved(await send(root + '/' + key), key)
    },
    async save(doc: CharacterProfile, original?: SavedProfile) {
      const body = checkedProfile(doc)
      if (!original) return saved(await send(root, 'POST', body))
      return saved(await send(root + '/' + original.id, 'PUT', body, original.revision), original.id)
    },
    async startPractice(profile: SavedProfile) {
      const body: StartPractice = { expectedRevision:profile.revision }
      const data = await send(root + '/' + profile.id + '/practice','POST',body)
      const pair = checkedPractice(data,profile.id)
      if (pair.profileRevision !== profile.revision || pair.maxHp !== profile.document.maxHp)
        throw new Error('Unexpected source revision.')
      return pair
    },
    async practice(profileId: string, key: string) {
      if (!id(key)) throw new Error('Invalid practice address.')
      return checkedPractice(await send('/api/v1/practice/' + key),profileId,key)
    },
    async damage(pair: PracticeView, body: PracticeDamage) {
      const data = await send('/api/v1/practice/' + pair.id + '/damage','POST',body,pair.revision)
      return checkedPractice(data,pair.profileId,pair.id)
    },
    async remove(original: SavedProfile) {
      if (await send(root + '/' + original.id, 'DELETE', undefined, original.revision) !== null)
        throw new Error('Delete was not confirmed.')
    },
  }
}

export type ProfileLibrary = NonNullable<Awaited<ReturnType<typeof profileLibrary>>>
