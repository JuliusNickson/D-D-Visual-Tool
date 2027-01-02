import { useState } from 'react'
import type { CombatView, MapCell, CharacterProfile } from '../../../../../shared/protocol'
import { exampleProfiles } from '../../../../../shared/profiles'
import { stoneBoard } from '../maps/library'
import type { Placed, SkirmishApi } from '../skirmish/roster'
import { command, draftCreator } from './api'

const cell = (x: number, y: number, z = 0): MapCell => ({ x, y, z })
const item = (n: number) => '09000000-0000-4000-8000-' + String(n).padStart(12, '0')
const door = item(10)
const support = item(40)
const deck = [9, 10, 11].flatMap((x) => [cell(x, 9), cell(x, 10)])

function waystation() {
  const doc = stoneBoard('Ruined Waystation', 20, 20)
  const m = doc.mapData
  // A cut through the rock. A southern ford keeps both banks reachable after collapse.
  m.surfaces = m.surfaces.filter(
    ({ x, y }) => (x < 9 || x > 11 || y === 9 || y === 10 || y === 18) && !(x === 14 && y === 10),
  )
  for (const floor of m.surfaces) if (floor.x >= 15 && floor.y >= 4 && floor.y <= 14) floor.z = 1
  m.connections.push({ id: item(30), kind: 'stairs', lower: cell(13, 10), upper: cell(15, 10, 1) })
  for (let y = 5; y <= 15; y++) {
    m.edges.push({
      id: item(y),
      at: cell(5, y),
      side: 'positiveX',
      kind: y === 10 ? 'door' : 'wall',
      state: y === 10 ? 'closed' : y === 6 || y === 14 ? 'broken' : 'intact',
    })
  }
  for (const y of [5, 15])
    for (let x = 2; x < 6; x++)
      m.edges.push({
        id: item(100 + y * 10 + x),
        at: cell(x, y),
        side: y === 5 ? 'negativeY' : 'positiveY',
        kind: 'wall',
        state: x === 3 ? 'broken' : 'intact',
      })
  for (const [i, at] of [cell(8, 8), cell(3, 6), cell(12, 12), cell(17, 6, 1)].entries())
    m.props.push({ id: item(40 + i), assetId: 'dungeon_crate', at, facing: 0 })
  return doc
}

const lineup: [string, MapCell][] = [
  ['Vale', cell(3, 10)],
  ['Orla', cell(2, 9)],
  ['Kest', cell(2, 11)],
  ['Bryn', cell(3, 8)],
  ['Sable', cell(3, 12)],
  ['Gate hound', cell(8, 11)],
  ['Bridge sentry', cell(10, 9)],
  ['Ford guard', cell(12, 17)],
  ['Tower archer', cell(16, 10, 1)],
]

async function create(api: SkirmishApi, saved: (id: string) => void) {
  const map = await api.maps.create(waystation())
  const placed: Placed[] = []
  const scores: Record<string, string> = {}
  for (const [i, [name, at]] of lineup.entries()) {
    const base = exampleProfiles[i < 5 ? 0 : 1]
    const profile: CharacterProfile = {
      ...base,
      name,
      sizeCells: 1,
      emblem: (['hawk', 'wolf', 'stag', 'serpent'] as const)[i % 4],
      abilities: i === 8 ? [exampleProfiles[0].abilities[0]] : base.abilities,
    }
    const actor = await api.profiles.save(profile)
    const key = actor.id
    scores[key] = String(20 - i)
    placed.push({
      key,
      profileId: key,
      profileRevision: actor.revision,
      at,
      name,
      kind: profile.kind,
      emblem: profile.emblem,
      sizeCells: 1,
      speedFeet: profile.speeds.walk,
      flightSpeedFeet: profile.speeds.fly,
    })
  }
  let view = await draftCreator()(map, placed, scores)
  saved(view.id)
  view = (await command(view, { kind: 'start' })).view
  view = (await command(view, { kind: 'setDoor', doorId: door, state: 'locked' })).view
  view = (await command(view, { kind: 'setObjectHp', objectId: support, currentHp: 30, maximumHp: 30 })).view
  return (await command(view, { kind: 'setBreakTrigger', objectId: support, cells: deck })).view
}

export function Waystation({ api, open }: { api: SkirmishApi; open: (v: CombatView) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [id, saved] = useState('')
  return (
    <details className="walk-panel waystation">
      <summary>Playtest · Ruined Waystation</summary>
      <p>
        Cross a ravine under fire from the tower. The crate at (8, 8) supports the bridge. A ford lies to the
        south.
      </p>
      <p>
        Each run saves a new 20 × 20 map and nine profiles, then starts combat with five heroes and four enemies.
        Use a test library.
      </p>
      <div className="walk-actions">
        <button
          className="gold"
          disabled={busy || !!id}
          onClick={async () => {
            setBusy(true)
            setError('')
            try {
              open(await create(api, saved))
            } catch (e) {
              setError(
                (e instanceof Error ? e.message : 'Setup interrupted.') +
                  ' Check the library before retrying. Earlier saves may remain.',
              )
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy ? 'Preparing fight…' : 'Start waystation playtest'}
        </button>
      </div>
      {error && (
        <p role="alert">
          {error} {id && <a href={'/battlefield/combat/' + id}>Open partial fight</a>}
        </p>
      )}
    </details>
  )
}
