import { describe as group, expect, it } from 'vitest'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { CombatCommand, CombatView } from '../../../../../shared/protocol'
import { checkedHistory, checkedOutcome, describe } from './history'
import { objectNames, untouched } from './terrain'

const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const view: CombatView = {
  conditions: [], lockedDoors: [], terrain: untouched,
  id: id(1), revision: 3, templateId: id(2), sourceRevision: 1, document: lanternTavern, phase: 'active', round: 1, current: id(3),
  combatants: [3, 4].map(n => ({ id: id(n), name: 'Hawk ' + n, kind: 'player', emblem: 'hawk', sizeCells: 1,
    speedFeet: 30, remainingFeet: 30, flightSpeedFeet: 0, remainingFlightFeet: 0, position: { x: n, y: 0, z: 0 } })),
  order: [],
}
const names = { creature: (key: string) => 'Hawk ' + key.slice(-1), place: ({ x, y }: { x: number; y: number }) => x + ',' + y,
  object: () => 'the door at the hall' }
const at = '2026-12-31T12:00:00Z'
const roll = { kind: 'roll', diceCount: 2, dieSides: 6, bonus: 1 } as const
const hit = { ...roll, target: { combatantId: id(4), damageType: 'fire' } } as const
const result = { kind: 'roll', faces: [2, 5], total: 8, damage: null }
const fix = { kind: 'overrideHp', combatantId: id(4), currentHp: 5, temporaryHp: 2, reason: 'Missed resistance' } as const
const fixed = { kind: 'overrideHp', previousHp: 0, previousTemporaryHp: 0, currentHp: 5, temporaryHp: 2 }
const log = {
  revision: 3,
  events: [
    { revision: 3, at, command: hit, outcome: { ...result, damage: 16 } },
    { revision: 2, at, command: { kind: 'start' } },
    { revision: 1, at, command: null },
  ],
}

group('doors in the log', () => {
  const doorId = lanternTavern.mapData.edges.find(e => e.kind === 'door')!.id
  const use = { kind: 'useDoor', combatantId: id(3), doorId, open: true } as const
  const lock = { kind: 'setDoor', doorId, state: 'locked' } as const
  const used = (actionSpent: unknown) => ({ kind: 'doorUsed', actionSpent })
  const read = (command: unknown, outcome?: unknown) =>
    checkedHistory({ ...log, events: [{ revision: 3, at, command, outcome }, ...log.events.slice(1)] }, view)
  it('says who used a door and when it cost an action', () => {
    expect(read(use, used(false)).events[0]).toEqual({ revision: 3, at, command: use, outcome: used(false) })
    expect(read(lock).events[0].command).toEqual(lock)
    expect(describe(use, { kind: 'doorUsed', actionSpent: false }, names)).toBe('Hawk 3 opened the door at the hall.')
    expect(describe({ ...use, open: false }, { kind: 'doorUsed', actionSpent: true }, names)).toBe('Hawk 3 closed the door at the hall with an action.')
    expect(describe(lock, undefined, names)).toBe('DM locked the door at the hall.')
  })
  it.each([
    [use, undefined], [use, used('yes')], [lock, used(false)], [{ ...use, open: 1 }, used(false)],
    [{ ...use, doorId: lanternTavern.mapData.edges[0].id }, used(false)], [{ ...lock, state: 'broken' }, undefined],
  ])('rejects an invalid door entry %#', (command, outcome) => expect(() => read(command, outcome)).toThrow())
})

group('dice and correction results', () => {
  it('keeps the confirmed faces, total and damage', () => {
    expect(checkedOutcome(result, roll)).toEqual(result)
    expect(checkedOutcome({ ...result, damage: 0 }, hit)).toEqual({ ...result, damage: 0 })
    expect(checkedOutcome(fixed, fix)).toEqual(fixed)
    expect(checkedOutcome(undefined, { kind: 'start' })).toBeUndefined()
    const low = { ...roll, bonus: -100 }
    expect(checkedOutcome({ ...result, total: -93 }, low)).toMatchObject({ total: -93 })
    expect(checkedOutcome({ ...result, total: -93, damage: 0 }, { ...low, target: hit.target })).toMatchObject({ damage: 0 })
  })
  it.each<[string, unknown, CombatCommand]>([
    ['a missing roll', undefined, roll],
    ['a missing die', { ...result, faces: [8] }, roll],
    ['an impossible face', { ...result, faces: [1, 7], total: 9 }, roll],
    ['a wrong total', { ...result, total: 9 }, roll],
    ['damage from a check', { ...result, damage: 8 }, roll],
    ['no damage from a hit', result, hit],
    ['more than double damage', { ...result, damage: 17 }, hit],
    ['a different correction', { ...fixed, currentHp: 6 }, fix],
    ['a result nobody asked for', result, { kind: 'pause' }],
  ])('rejects %s', (_, value, command) => expect(() => checkedOutcome(value, command)).toThrow())
})

group('combat log', () => {
  it('reads newest first, down to creation', () => {
    expect(checkedHistory(log, view)).toEqual(log)
    expect(checkedHistory({ ...log, events: log.events.slice(1) }, view, 3).events).toHaveLength(2)
    // Another tab may have moved on since this view was read.
    expect(checkedHistory(log, { ...view, revision: 2 }).revision).toBe(3)
  })
  it.each([
    ['an older log', { ...log, revision: 2, events: log.events.slice(1) }],
    ['a gap', { ...log, events: [log.events[0], log.events[2]] }],
    ['a repeat', { ...log, events: [log.events[0], ...log.events] }],
    ['no entries', { ...log, events: [] }],
    ['a stranger', { ...log, events: [{ ...log.events[0], command: { kind: 'endTurn', combatantId: id(9) }, outcome: undefined }] }],
    ['an unknown command', { ...log, events: [{ revision: 3, at, command: { kind: 'explode' } }] }],
    ['a bad date', { ...log, events: [{ ...log.events[0], at: 'today' }] }],
    ['a change without a command', { ...log, events: [{ revision: 3, at, command: null }] }],
    ['a correction without a reason', { ...log, events: [{ revision: 3, at, command: { ...fix, reason: ' ' }, outcome: fixed }] }],
  ])('rejects %s', (_, value) => expect(() => checkedHistory(value, view)).toThrow())

  it('describes each kind of change with names and confirmed numbers', () => {
    const who = { combatantId: id(4) }
    const say = (command: CombatCommand | null, outcome?: unknown) => describe(command, checkedOutcome(outcome, command), names)
    expect(say(null)).toBe('Combat created.')
    expect(say(roll, result)).toBe('Rolled 2d6+1: 2, 5. Total 8.')
    expect(say(hit, { ...result, damage: 16 })).toBe('Rolled 2d6+1: 2, 5. Total 8. 16 fire damage to Hawk 4 after defenses.')
    expect(say(fix, fixed)).toBe('Hawk 4 corrected to 5 HP and 2 temp, from 0 HP and 0 temp.')
    expect(say({ kind: 'endTurn', ...who })).toBe('Hawk 4’s turn ended.')
    expect(say({ kind: 'spend', ...who, resource: 'bonusAction' })).toBe('Hawk 4 used a bonus action.')
    expect(say({ kind: 'walk', ...who, destination: { x: 2, y: 3, z: 0 } })).toBe('Hawk 4 walked to 2,3.')
    expect(say({ kind: 'typedDamage', ...who, parts: [{ damageType: 'cold', amount: 3 }, { damageType: 'fire', amount: 4 }] }))
      .toBe('3 cold + 4 fire damage to Hawk 4 before defenses.')
    expect(say({ kind: 'damage', ...who, amount: 10 })).toBe('10 final damage to Hawk 4.')
    expect(say({ kind: 'adjudicate', ...who, status: 'defeated' })).toBe('Hawk 4 was marked defeated.')
  })
})

group('broken terrain', () => {
  const { edges, props } = lanternTavern.mapData
  const wall = edges.find(e => e.kind === 'wall')!
  const crate = props.find(p => p.assetId === 'dungeon_crate')!
  const mapData = { ...lanternTavern.mapData, edges: edges.filter(e => e !== wall), props: props.filter(p => p !== crate) }
  const fight = { ...view, document: { ...lanternTavern, mapData }, terrain: { ...untouched, brokenEdges: [wall], brokenProps: [crate] } }
  const objects = objectNames(fight, names.place)
  const say = { ...names, object: (id: string) => objects.get(id) ?? '' }
  const cells = [{ x: 1, y: 2, z: 0 }, { x: 2, y: 2, z: 0 }]
  it.each<[CombatCommand, unknown, string]>([
    [{ kind: 'setObjectHp', objectId: crate.id, currentHp: 5, maximumHp: 9 }, undefined, 'DM set the crate at 2,2 to 5 of 9 HP.'],
    [{ kind: 'damageObject', objectId: crate.id, amount: 4 }, { kind: 'objectDamaged', remainingHp: 1 }, '4 damage to the crate at 2,2. 1 HP left.'],
    [{ kind: 'damageObject', objectId: crate.id, amount: 4 }, { kind: 'objectDamaged', remainingHp: 0 }, '4 damage to the crate at 2,2. It broke.'],
    [{ kind: 'breakObject', objectId: wall.id }, undefined, 'DM broke ' + objects.get(wall.id) + '.'],
    [{ kind: 'collapseFloor', cells }, { kind: 'floorCollapsed', unsupported: [id(4)] }, 'Floor collapsed at 1,2, 2,2. No floor under Hawk 4.'],
    [{ kind: 'collapseFloor', cells }, { kind: 'floorCollapsed', unsupported: [] }, 'Floor collapsed at 1,2, 2,2.'],
    [{ kind: 'landCreature', combatantId: id(4), destination: cells[0], damage: 6 }, undefined, 'Hawk 4 landed at 1,2 and took 6 damage.'],
    [{ kind: 'landCreature', combatantId: id(4), destination: cells[0], damage: 0 }, undefined, 'Hawk 4 landed at 1,2.'],
  ])('reads and describes %j', (command, outcome, text) => {
    const events = [{ ...log.events[0], command, outcome }, ...log.events.slice(1)]
    const event = checkedHistory({ ...log, events }, fight).events[0]
    expect(describe(event.command, event.outcome, say)).toBe(text)
  })
  it.each<[unknown, unknown]>([
    [{ kind: 'breakObject', objectId: id(9) }, undefined],
    [{ kind: 'collapseFloor', cells: [] }, { kind: 'floorCollapsed', unsupported: [] }],
    [{ kind: 'collapseFloor', cells }, undefined],
    [{ kind: 'damageObject', objectId: crate.id, amount: 4 }, undefined],
  ])('rejects %j', (command, outcome) => {
    const events = [{ ...log.events[0], command, outcome }, ...log.events.slice(1)]
    expect(() => checkedHistory({ ...log, events }, fight)).toThrow()
  })
})

group('condition events', () => {
  const removed = { kind: 'conditionsRemoved', conditionIds: [3, 4] }
  const remove = { kind: 'removeCondition', conditionId: 3 } as const
  it('describes a cascade and automatic expiry without guessing from the current roster', () => {
    const result = checkedOutcome(removed, remove)
    expect(describe(remove, result, names)).toBe('Removed #3, #4.')
    expect(describe({ kind: 'endTurn', combatantId: id(4) }, result, names)).toBe('Hawk 4’s turn ended. Removed #3, #4.')
  })
  it('rejects missing, repeated or unrelated removals', () => {
    expect(() => checkedOutcome(undefined, remove)).toThrow()
    expect(() => checkedOutcome(removed, { kind: 'pause' })).toThrow()
    for (const conditionIds of [[], [3, 3], [5], [3, 2]])
      expect(() => checkedOutcome({ ...removed, conditionIds }, remove)).toThrow()
  })
})
