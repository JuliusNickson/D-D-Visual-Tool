import { describe, expect, it } from 'vitest'
import { lanternTavern } from '../../../../../shared/lantern-tavern'
import type { CombatView } from '../../../../../shared/protocol'
import { inspectCommand, inspectFight } from './inspect'
import { debugParty } from './sandbox'

const id = (n: number) => '00000000-0000-4000-8000-00000000000' + n
const door = lanternTavern.mapData.edges.find(e => e.kind === 'door')!

const view: CombatView = {
  id: id(1), templateId: id(2), sourceRevision: 1, revision: 4, round: 1, phase: 'active', current: id(3),
  document: lanternTavern, lockedDoors: [door.id],
  combatants: [
    { id: id(3), name: 'Debug scout', kind: 'player', emblem: 'hawk', sizeCells: 1, position: { x: 5, y: 9, z: 0 },
      speedFeet: 30, remainingFeet: 25, flightSpeedFeet: 40, remainingFlightFeet: 40 },
    { id: id(4), name: 'Debug lookout', kind: 'player', emblem: 'serpent', sizeCells: 1, position: { x: 9, y: 3, z: 2 },
      speedFeet: 30, remainingFeet: 30, flightSpeedFeet: 30, remainingFlightFeet: 30 },
  ],
  order: [
    { combatantId: id(3), initiative: 18, currentHp: 32, maximumHp: 32, temporaryHp: 0, downStatus: null,
      action: true, bonusAction: true, reaction: true, interaction: true },
    { combatantId: id(4), initiative: 12, currentHp: 32, maximumHp: 32, temporaryHp: 0, downStatus: null,
      action: true, bonusAction: true, reaction: true, interaction: true },
  ],
  conditions: [],
  terrain: {
    objectHp: [{ objectId: door.id, currentHp: 12, maximumHp: 20 }],
    brokenEdges: [], brokenProps: [], collapsed: [{ x: 8, y: 3, z: 2 }], unsupported: [id(4)],
    breakTriggers: [{ objectId: door.id, cells: [{ x: 9, y: 3, z: 2 }] }],
  },
}

describe('debug fight inspection', () => {
  it('places the tavern party beside the door, on the balcony and on open ground', () => {
    expect(debugParty.map(p => p.at)).toEqual([{ x: 5, y: 9, z: 0 }, { x: 9, y: 3, z: 2 }, { x: 1, y: 7, z: 0 }])
  })

  it('reads confirmed doors, losses and who still needs a landing', () => {
    const rows = Object.fromEntries(inspectFight(view).map(row => [row.label, row.value]))
    expect(rows.Doors).toContain('Locked')
    expect(rows['Locked doors']).toContain('south side')
    expect(rows['Object HP']).toContain('12/20 HP')
    expect(rows['Collapsed squares']).toContain('Balcony (8, 3)')
    expect(rows['Unsupported creatures']).toBe('Debug lookout')
    expect(rows['Collapse links']).toContain('Balcony (9, 3)')
    expect(rows.Conditions).toBe('None')
    expect(rows['Debug scout']).toContain('walk 25/30')
    expect(rows['Debug lookout']).toContain('needs landing')
  })

  it('prints the last confirmed command without inventing an outcome', () => {
    expect(inspectCommand({ kind: 'setDoor', doorId: door.id, state: 'locked' })).toContain('"state": "locked"')
    expect(inspectCommand({ kind: 'breakObject', objectId: door.id }, { kind: 'objectDamaged', remainingHp: 0 }))
      .toContain('objectDamaged')
  })
})
