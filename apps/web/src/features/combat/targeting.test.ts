import { describe, expect, it } from 'vitest'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { CombatView } from '../../../../../shared/protocol'
import { checkedAbilities, checkedPreview, requestFor, type AimSettings } from './targeting'
import { untouched } from './terrain'

const origin = { x: 8, y: 3, z: 0 }
const upper = { ...origin, z: 2 }
const view: CombatView = {
  conditions: [], lockedDoors: [], terrain: untouched,
  id: 'fight', revision: 2, templateId: 'map', sourceRevision: 1, document: lanternTavern,
  phase: 'active', round: 1, current: 'a',
  combatants: ['a','b'].map(id => ({ id, name: 'Hawk', kind: 'player', emblem: 'hawk', sizeCells: 1,
    speedFeet: 30, remainingFeet: 30, flightSpeedFeet: 0, remainingFlightFeet: 0, position: id === 'a' ? origin : upper })),
  order: ['a','b'].map(combatantId => ({ combatantId, initiative: 7, currentHp: 20, maximumHp: 20,
    temporaryHp: 0, downStatus: null, action: true, bonusAction: true, reaction: true, interaction: true })),
}
const settings: AimSettings = { actor: 'a', target: 'b', origin, shape: 'sphere', feet: 20, facing: 7 }
const target = { combatantId: 'b', distanceFt: 10, cover: 'total' }
const preview = { revision: 2, distanceFt: 0, cover: 'none', cells: [origin, upper], targets: [target], inRange: null }
const request = requestFor(settings)

describe('read-only targeting', () => {
  it('only sends the fields used by each shape, including the first ability at index zero', () => {
    expect(request).toEqual({ combatantId: 'a', aim: { kind: 'sphere', origin, radiusFt: 20 } })
    expect(requestFor({ ...settings, shape: 'creature', ability: 0 })).toEqual({
      combatantId: 'a', ability: 0, aim: { kind: 'creature', combatantId: 'b' },
    })
    for (const kind of ['line', 'cone'] as const)
      expect(requestFor({ ...settings, shape: kind }).aim).toEqual({ kind, origin, lengthFt: 20, facing: 7 })
    expect(requestFor({ ...settings, shape: 'cube' }).aim).toEqual({ kind: 'cube', origin, sizeFt: 20 })
  })
  it('preserves elevations, total cover and out-of-range suggestions', () => {
    const data = { ...preview, inRange: false }
    expect(checkedPreview(data, view, { ...request, ability: 0 })).toEqual(data)
  })
  it.each([
    { revision: 3 }, { inRange: true }, { cells: [upper, upper] }, { cells: [{ ...origin, x: 99 }] },
    { cells: [{ ...origin, z: '0' }] }, { targets: [target, target] }, { targets: [{ ...target, combatantId: 'x' }] },
    { distanceFt: -5 }, { distanceFt: 2 }, { cover: 'unknown' }, { targets: [{ ...target, cover: null }] },
  ])('rejects stale or malformed suggestions %#', change => {
    expect(() => checkedPreview({ ...preview, ...change }, view, request)).toThrow()
  })
  it('checks the ruler recipient and the presence of a range result', () => {
    expect(() => checkedPreview(preview, view, { ...request, ability: 1 })).toThrow()
    expect(() => checkedPreview(preview, view, requestFor({ ...settings, shape: 'creature', target: 'a' }))).toThrow()
  })
  it('requires exactly the saved roster and validates captured abilities', () => {
    const a = { combatantId: 'a', abilities: [] }
    const b = { combatantId: 'b', abilities: [] }
    const saved = { revision: 2, combatants: [b, a] }
    expect(checkedAbilities(saved, view)).toEqual(saved)
    for (const combatants of [[a], [b, b], [a, { ...b, abilities: [{}] }]])
      expect(() => checkedAbilities({ ...saved, combatants }, view)).toThrow()
    expect(() => checkedAbilities({ ...saved, revision: 1 }, view)).toThrow()
  })
})
