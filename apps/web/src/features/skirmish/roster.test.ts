import { describe, expect, it } from 'vitest'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { MoveRange, SavedTemplate, SkirmishView, WalkPoint } from '../../../../../shared/protocol'
import { canPass, cellsOf, checkedMove, checkedRange, checkedRoute, checkedSkirmish, checkedStart, labels, openFloor, overlap, rejectedIndex, stopCost, type Placed } from './roster'

const uuid = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const at = (x: number, y: number, z = 0) => ({ x, y, z })
const hero = { id: uuid(1), name: 'Hero', kind: 'player', emblem: 'hawk', sizeCells: 1, position: at(8, 3, 2),
  speedFeet: 30, remainingFeet: 30 } as const
const ogre = { ...hero, id: uuid(2), name: 'Ogre', kind: 'enemy', sizeCells: 2, position: at(4, 8) } as const
const view: SkirmishView = { id: uuid(3), revision: 1, templateId: uuid(4), sourceRevision: 5,
  document: lanternTavern, combatants: [hero, ogre] }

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
    ['more movement than its speed', { ...view, combatants: [{ ...hero, remainingFeet: 35 }] }],
    ['an unknown side', { ...view, combatants: [{ ...hero, kind: 'neutral' }] }],
  ])('rejects %s', (_, value) => expect(() => checkedSkirmish(value, view.id)).toThrow())

  it('starts only with the creatures and map revision that were sent', () => {
    const map: SavedTemplate = { id: uuid(4), revision: 5, createdAt: '', updatedAt: '', document: lanternTavern }
    const placed = [hero, ogre].map((c): Placed => ({ key: c.id, profileId: uuid(6), profileRevision: 1, name: c.name,
      kind: c.kind, emblem: c.emblem, sizeCells: c.sizeCells, speedFeet: c.speedFeet, at: c.position }))
    expect(checkedStart(view, map, placed)).toEqual(view)
    for (const bad of [{ ...view, revision: 2 }, { ...view, sourceRevision: 4 }, { ...view, templateId: uuid(7) },
      { ...view, combatants: [hero] }, { ...view, combatants: [ogre, hero] },
      { ...view, combatants: [{ ...hero, position: at(9, 3, 2) }, ogre] },
      { ...view, combatants: [{ ...hero, remainingFeet: 5 }, ogre] },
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
    ]) expect(() => checkedMove({ ...moved, ...change }, now, range, walker.id, balcony)).toThrow('Unexpected move response.')
  })
})
