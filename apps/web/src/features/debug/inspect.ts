import type { CombatCommand, CombatOutcome, CombatView, MapCell } from '../../../../../shared/protocol'
import { tileName } from '../maps/floors'
import { isTavern } from '../maps/tavern'
import { doorsOf, stateNames } from '../combat/doors'
import { labels as conditionNames } from '../combat/conditions'
import { objectNames } from '../combat/terrain'
import { labels } from '../skirmish/roster'

export type InspectRow = { label: string; value: string }

const placeOf = (view: CombatView) => {
  const tavern = isTavern(view.document)
  return (at: MapCell) => tileName(at, tavern)
}

/** Confirmed door, terrain and roster facts from the saved fight. Rust remains the source. */
export function inspectFight(view: CombatView): InspectRow[] {
  const place = placeOf(view)
  const names = labels(view.combatants)
  const objects = objectNames(view, place)
  const doors = doorsOf(view)
  const hp = new Map(view.terrain.objectHp.map(o => [o.objectId, o.currentHp + '/' + o.maximumHp + ' HP']))
  const rows: InspectRow[] = [
    { label: 'Revision', value: String(view.revision) },
    { label: 'Phase', value: view.phase + (view.round ? ' · round ' + view.round : '') },
    { label: 'Current creature', value: view.current ? names[view.combatants.findIndex(c => c.id === view.current)] : 'None' },
    { label: 'Doors', value: doors.length
      ? doors.map(d => stateNames[d.state] + ' · ' + (objects.get(d.id) ?? d.id)).join('; ')
      : 'None on this map' },
    { label: 'Locked doors', value: view.lockedDoors.length
      ? view.lockedDoors.map(id => objects.get(id) ?? id).join('; ')
      : 'None' },
    { label: 'Object HP', value: view.terrain.objectHp.length
      ? view.terrain.objectHp.map(o => (objects.get(o.objectId) ?? o.objectId) + ' · ' + hp.get(o.objectId)).join('; ')
      : 'None assigned' },
    { label: 'Broken edges', value: view.terrain.brokenEdges.length
      ? view.terrain.brokenEdges.map(e => objects.get(e.id) ?? e.id).join('; ')
      : 'None' },
    { label: 'Broken props', value: view.terrain.brokenProps.length
      ? view.terrain.brokenProps.map(p => objects.get(p.id) ?? p.id).join('; ')
      : 'None' },
    { label: 'Collapsed squares', value: view.terrain.collapsed.length
      ? view.terrain.collapsed.map(place).join('; ')
      : 'None' },
    { label: 'Unsupported creatures', value: view.terrain.unsupported.length
      ? view.terrain.unsupported.map(id => names[view.combatants.findIndex(c => c.id === id)]).join('; ')
      : 'None' },
    { label: 'Collapse links', value: view.terrain.breakTriggers?.length
      ? view.terrain.breakTriggers.map(t => (objects.get(t.objectId) ?? t.objectId) + ' holds ' + t.cells.map(place).join(', ')).join('; ')
      : 'None' },
    { label: 'Conditions', value: view.conditions.length
      ? view.conditions.map(({ effect }) => conditionNames[effect.kind] + ' · ' + names[view.combatants.findIndex(c => c.id === effect.targetId)]).join('; ')
      : 'None' },
    { label: 'Standing floor', value: view.document.mapData.surfaces.length + ' squares' },
    { label: 'Standing walls', value: String(view.document.mapData.edges.filter(e => e.kind === 'wall' && e.state === 'intact').length) },
    { label: 'Broken walls still drawn', value: String(view.document.mapData.edges.filter(e => e.state === 'broken').length) },
  ]
  for (const [i, creature] of view.combatants.entries()) {
    const turn = view.order.find(t => t.combatantId === creature.id)
    rows.push({
      label: names[i],
      value: place(creature.position) + ' · ' + (turn ? turn.currentHp + '/' + turn.maximumHp + ' HP' : 'no turn')
        + ' · walk ' + creature.remainingFeet + '/' + creature.speedFeet
        + ' · fly ' + creature.remainingFlightFeet + '/' + creature.flightSpeedFeet
        + (view.terrain.unsupported.includes(creature.id) ? ' · needs landing' : ''),
    })
  }
  return rows
}

export function inspectCommand(command: CombatCommand, outcome?: CombatOutcome) {
  return JSON.stringify({ command, outcome: outcome ?? null }, null, 2)
}
