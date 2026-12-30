import { describe, expect, it } from 'vitest'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { MoveRange, OverrideEntry, OverrideIntent, SavedTemplate, SkirmishView, WalkPoint } from '../../../../../shared/protocol'
import { canPass, cellsOf, checkedEffect, checkedDisplacement, checkedMove, checkedOverride, checkedRange, checkedRoute, checkedSkirmish, checkedStart, labels, openFloor, overlap, rejectedIndex, stopCost, type Placed } from './roster'

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const at = (x: number, y: number, z = 0) => ({ x, y, z })
const hero = { id: uuid(1), name: 'Hero', kind: 'player', emblem: 'hawk', sizeCells: 1, position: at(8, 3, 2),
  speedFeet: 30, remainingFeet: 30, flightSpeedFeet: 40, remainingFlightFeet: 40 } as const
const ogre = { ...hero, id: uuid(2), name: 'Ogre', kind: 'enemy', sizeCells: 2, position: at(4, 8) } as const
const view: SkirmishView = { id: uuid(3), revision: 1, templateId: uuid(4), sourceRevision: 5,
  document: lanternTavern, combatants: [hero, ogre], overrides: [] }

describe('creature spaces', () => {
  it('covers a square that grows toward larger x and y', () => {
    expect(cellsOf({ at: at(3, 4, 1), sizeCells: 2 })).toEqual([at(3, 4, 1), at(4, 4, 1), at(3, 5, 1), at(4, 5, 1)])
  })

  it('finds shared squares on one floor only', () => {
    const wide = { at: at(3, 3), sizeCells: 3 }
    expect(overlap(wide, { at: at(5, 5), sizeCells: 1 })).toBe(true)
    expect(overlap({ at: at(5, 5), sizeCells: 2 }, wide)).toBe(true)
    expect(overlap(wide, { at: at(6, 5), sizeCells: 1 })).toBe(false)
    expect(overlap(wide, { at: at(5, 5, 1), sizeCells: 1 })).toBe(false)
  })

  it('needs clear floor under every square', () => {
    const open = openFloor(lanternTavern)
    expect(open({ at: at(8, 8), sizeCells: 1 })).toBe(true)
    // (8, 7) is under the stairs, (2, 2) holds a crate and (4, 5) is the far half of a table.
    for (const [x, y] of [[8, 7], [2, 2], [4, 5], [-1, 0]]) expect(open({ at: at(x, y), sizeCells: 1 })).toBe(false)
    expect(open({ at: at(1, 1), sizeCells: 2 })).toBe(false)
  })

  it('numbers repeated names in roster order', () => {
    expect(labels([{ name: 'Wolf' }, { name: 'Mira' }, { name: 'Wolf' }])).toEqual(['Wolf 1', 'Mira', 'Wolf 2'])
  })

  it('reads the creature named by a rejected start', () => {
    expect(rejectedIndex('combatants[12].at')).toBe(12)
    for (const path of [undefined, 'mapData', 'combatants[x].at', 'combatants[1].profileId']) expect(rejectedIndex(path)).toBeNull()
  })
})

describe('skirmish responses', () => {
  it('accepts a public snapshot', () => expect(checkedSkirmish(view, view.id)).toEqual(view))

  it.each([
    ['another skirmish', { ...view, id: uuid(9) }],
    ['revision zero', { ...view, revision: 0 }],
    ['an empty roster', { ...view, combatants: [] }],
    ['too many creatures', { ...view, combatants: Array(33).fill(hero) }],
    ['a broken map', { ...view, document: { ...lanternTavern, schemaVersion: 9 } }],
    ['a repeated creature', { ...view, combatants: [hero, { ...ogre, id: hero.id }] }],
    ['a shared space', { ...view, combatants: [ogre, { ...hero, position: at(5, 9) }] }],
    ['a missing floor', { ...view, combatants: [{ ...hero, position: at(8, 3, 1) }] }],
    ['a wide creature over an edge', { ...view, combatants: [{ ...ogre, position: at(8, 3, 2), sizeCells: 4 }] }],
    ['more movement than anyone may have', { ...view, combatants: [{ ...hero, remainingFeet: 1001 }] }],
    ['flight above the saved speed', { ...view, combatants: [{ ...hero, remainingFlightFeet: 41 }] }],
    ['negative flight speed', { ...view, combatants: [{ ...hero, flightSpeedFeet: -1 }] }],
    ['no override log', { ...view, overrides: undefined }],
    ['an unknown side', { ...view, combatants: [{ ...hero, kind: 'neutral' }] }],
  ])('rejects %s', (_, value) => expect(() => checkedSkirmish(value, view.id)).toThrow())

  it('starts only with the creatures and map revision that were sent', () => {
    const map: SavedTemplate = { id: uuid(4), revision: 5, createdAt: '', updatedAt: '', document: lanternTavern }
    const placed = [hero, ogre].map((c): Placed => ({ key: c.id, profileId: uuid(6), profileRevision: 1, name: c.name,
      kind: c.kind, emblem: c.emblem, sizeCells: c.sizeCells, speedFeet: c.speedFeet, flightSpeedFeet: c.flightSpeedFeet, at: c.position }))
    expect(checkedStart(view, map, placed)).toEqual(view)
    for (const bad of [{ ...view, revision: 2 }, { ...view, sourceRevision: 4 }, { ...view, templateId: uuid(7) },
      { ...view, combatants: [hero] }, { ...view, combatants: [ogre, hero] },
      { ...view, combatants: [{ ...hero, position: at(9, 3, 2) }, ogre] },
      { ...view, combatants: [{ ...hero, remainingFeet: 5 }, ogre] },
      { ...view, overrides: [{ revision: 2, combatantId: hero.id, reason: 'x', change: { kind: 'movement', fromFeet: 0, toFeet: 5 } }] },
    ]) expect(() => checkedStart(bad, map, placed)).toThrow()
  })
})

describe('movement responses', () => {
  const point = (x: number, y: number, z: number, costFeet: number): WalkPoint => ({ cell: at(x, y, z), costFeet })
  const walker = { ...hero, position: at(8, 8) }
  const friend = { ...hero, id: uuid(5), position: at(8, 6, 1) }
  const now: SkirmishView = { ...view, combatants: [walker, friend, ogre] }
  const range: MoveRange = { revision: 1, reachable: [point(8, 4, 2, 20), point(8, 3, 2, 25)], passing: [point(8, 6, 1, 10)] }
  const path = [point(8, 8, 0, 0), point(8, 6, 1, 10), point(8, 4, 2, 20), point(8, 3, 2, 25)]
  const balcony = at(8, 3, 2)
  const moved = { revision: 2, path, combatants: [{ ...walker, position: balcony, remainingFeet: 5 }, friend, ogre] }

  it('keeps stops and squares that can only be passed apart', () => {
    expect(checkedRange(range, now, walker.id)).toEqual(range)
    expect(stopCost(range, balcony)).toBe(25)
    expect(stopCost(range, friend.position)).toBeUndefined()
    expect(canPass(range, friend.position)).toBe(true)
    expect(canPass(range, balcony)).toBe(false)
  })

  it.each([
    ['a stop on an ally', { ...range, reachable: [point(8, 6, 1, 10)], passing: [] }],
    ['a stop on an enemy', { ...range, reachable: [point(5, 9, 0, 15)] }],
    ['a way through an enemy', { ...range, passing: [point(5, 9, 0, 15)] }],
    ['a free square listed as passing', { ...range, passing: [point(7, 8, 0, 5)] }],
    ['a tile in both lists', { ...range, passing: [point(8, 6, 1, 10), point(8, 6, 1, 10)] }],
    ['its own square', { ...range, reachable: [point(8, 8, 0, 5)] }],
    ['a cost above the allowance', { ...range, reachable: [point(8, 3, 2, 35)] }],
    ['a missing floor', { ...range, reachable: [point(8, 3, 1, 25)] }],
  ])('rejects %s', (_, value) => expect(() => checkedRange(value, now, walker.id)).toThrow('Unexpected'))

  it('reports a range for another revision as stale', () => {
    expect(() => checkedRange({ ...range, revision: 2 }, now, walker.id)).toThrow(expect.objectContaining({ status: 412 }))
  })

  it('accepts a route through an ally, but never one that ends there', () => {
    expect(checkedRoute(path, now, range, walker.id, balcony)).toEqual(path)
    expect(() => checkedRoute(path.slice(0, 2), now, range, walker.id, friend.position)).toThrow('Unexpected route.')
    for (const bad of [path.slice(1), path.slice(0, -1), [path[0], point(8, 6, 1, 5), path[2], path[3]],
      [path[0], point(7, 8, 0, 5), path[2], path[3]], [path[0], path[2], path[1], path[3]]])
      expect(() => checkedRoute(bad, now, range, walker.id, balcony)).toThrow('Unexpected route.')
  })

  it('accepts a move only when the mover paid for it and nobody else changed', () => {
    expect(checkedMove(moved, now, range, walker.id, balcony)).toEqual(moved)
    const [after] = moved.combatants
    for (const change of [{ revision: 1 }, { revision: 3 }, { combatants: [after, friend] }, { combatants: [friend, after, ogre] },
      { combatants: [{ ...after, remainingFeet: 10 }, friend, ogre] }, { combatants: [{ ...after, position: at(9, 3, 2) }, friend, ogre] },
      { combatants: [after, { ...friend, remainingFeet: 25 }, ogre] },
      { combatants: [{ ...after, remainingFlightFeet: 15 }, friend, ogre] },
    ]) expect(() => checkedMove({ ...moved, ...change }, now, range, walker.id, balcony)).toThrow('Unexpected move response.')
  })
})

describe('override responses', () => {
  const spot = at(9, 2, 2)
  const lift: OverrideEntry = { revision: 2, combatantId: ogre.id, reason: 'Lifted', change: { kind: 'place', from: ogre.position, to: spot } }
  const dash: OverrideEntry = { revision: 3, combatantId: hero.id, reason: 'Dash', change: { kind: 'movement', fromFeet: 30, toFeet: 60 } }
  const place: OverrideIntent = { change: { kind: 'place', at: spot }, reason: ' Lifted ' }
  const reply = { revision: 2, entry: lift, combatants: [hero, { ...ogre, position: spot }] }

  it('reads a log in order, and movement above a creature\'s speed', () => {
    const later = { ...view, revision: 5, combatants: [{ ...hero, remainingFeet: 60 }, ogre], overrides: [lift, dash] }
    expect(checkedSkirmish(later)).toEqual(later)
  })

  it.each([
    ['the wrong order', [dash, lift]],
    ['a repeated revision', [lift, { ...dash, revision: 2 }]],
    ['a later revision', [{ ...lift, revision: 6 }]],
    ['the first revision', [{ ...lift, revision: 1 }]],
    ['an unknown creature', [{ ...lift, combatantId: uuid(9) }]],
    ['no reason', [{ ...lift, reason: ' ' }]],
    ['a long reason', [{ ...lift, reason: 'x'.repeat(201) }]],
    ['a missing floor', [{ ...lift, change: { ...lift.change, to: at(9, 2, 1) } }]],
    ['too much movement', [{ ...dash, change: { ...dash.change, toFeet: 1001 } }]],
    ['an unknown change', [{ ...lift, change: { kind: 'hp' } }]],
  ])('rejects a log with %s', (_, overrides) =>
    expect(() => checkedSkirmish({ ...view, revision: 5, overrides })).toThrow('Unexpected override.'))

  it('accepts an override only when it did exactly what was asked', () => {
    expect(checkedOverride(reply, view, ogre.id, place)).toEqual(reply)
    const change = { ...lift.change }
    for (const bad of [{ revision: 3 }, { entry: { ...lift, reason: 'Other' } }, { entry: { ...lift, revision: 3 } },
      { entry: { ...lift, combatantId: hero.id } }, { entry: { ...lift, change: { ...change, from: at(1, 1) } } },
      { entry: { ...lift, change: { ...change, to: at(8, 2, 2) } } }, { entry: { ...lift, change: dash.change } },
      { combatants: [hero, ogre] }, { combatants: [hero, { ...ogre, position: spot, remainingFeet: 0 }] },
      { combatants: [{ ...hero, remainingFeet: 5 }, { ...ogre, position: spot }] },
    ]) expect(() => checkedOverride({ ...reply, ...bad }, view, ogre.id, place)).toThrow('Unexpected')
  })

  it('checks a movement override the same way', () => {
    const intent: OverrideIntent = { change: { kind: 'movement', remainingFeet: 60 }, reason: 'Dash' }
    const good = { revision: 2, entry: { ...dash, revision: 2 }, combatants: [{ ...hero, remainingFeet: 60 }, ogre] }
    expect(checkedOverride(good, view, hero.id, intent)).toEqual(good)
    expect(() => checkedOverride({ ...good, combatants: [hero, ogre] }, view, hero.id, intent)).toThrow('Unexpected')
    expect(() => checkedOverride({ ...good, entry: { ...good.entry, change: { ...dash.change, fromFeet: 0 } } }, view, hero.id, intent))
      .toThrow('Unexpected')
  })
})

describe('special movement responses', () => {
  const who = hero.id
  const now = { ...view, combatants: [{ ...hero, position: at(1, 8) }] }
  const intent = { kind: 'force', body: { dx: 1, dy: 0, distanceFeet: 15 } } as const
  const result = { path: [at(1, 8), at(2, 8), at(3, 8)], distanceFeet: 10, stoppedEarly: true }
  const accepted = { revision: 2, result, combatants: [{ ...hero, position: at(3, 8) }] }

  it('checks each push step, actual distance and both untouched balances', () => {
    expect(checkedDisplacement(accepted, now, who, intent, result)).toEqual(accepted)
    for (const change of [{ stoppedEarly: false }, { distanceFeet: 15 }, { path: [at(1, 8), at(2, 9), at(3, 8)] }])
      expect(() => checkedEffect({ ...result, ...change }, now, who, intent)).toThrow()
    for (const change of [{ remainingFeet: 25 }, { remainingFlightFeet: 35 }])
      expect(() => checkedDisplacement({ ...accepted, combatants: [{ ...accepted.combatants[0], ...change }] },
        now, who, intent, result)).toThrow()
  })
  it('checks teleport range across levels and rejects intervening cells', () => {
    const jump = { kind: 'teleport', body: { destination: at(8, 3), rangeFeet: 10 } } as const
    const outcome = { path: [hero.position, at(8, 3)], distanceFeet: 10, stoppedEarly: false }
    expect(checkedEffect(outcome, view, who, jump)).toEqual(outcome)
    expect(() => checkedEffect({ ...outcome, path: [...outcome.path, at(8, 3)] }, view, who, jump)).toThrow()
    expect(() => checkedEffect({ ...outcome, distanceFeet: 5 }, view, who, jump)).toThrow()
  })
  it('accepts air only as a bounded flight waypoint and spends flight alone', () => {
    const path = [at(1, 8), at(1, 8, 1), at(2, 8, 1), at(2, 8)].map((cell, i) => ({ cell, costFeet: i * 5 }))
    const range = { revision: 1, passing: path.slice(1, 3), reachable: path.slice(3) }
    expect(checkedRange(range, now, who, 'flight')).toEqual(range)
    expect(() => checkedRange(range, now, who)).toThrow()
    expect(() => checkedRange({ ...range, passing: [], reachable: path.slice(1) }, now, who, 'flight')).toThrow()
    expect(() => checkedRange({ ...range, passing: [{ cell: at(12, 8, 1), costFeet: 5 }] }, now, who, 'flight')).toThrow()
    const moved = { revision: 2, path, combatants: [{ ...hero, position: at(2, 8), remainingFlightFeet: 25 }] }
    expect(checkedMove(moved, now, range, who, at(2, 8), 'flight')).toEqual(moved)
    expect(() => checkedMove({ ...moved, path: [path[0], path[3]] }, now, range, who, at(2, 8), 'flight')).toThrow()
    expect(() => checkedMove({ ...moved, combatants: [{ ...moved.combatants[0], remainingFeet: 15 }] },
      now, range, who, at(2, 8), 'flight')).toThrow()
  })
})
