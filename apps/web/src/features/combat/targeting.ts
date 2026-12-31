import type { CombatAbilities, CombatAim, CombatView, MapCell, SuggestedCover, SuggestedTarget, TargetingPreview, TargetingRequest } from '../../../../../shared/protocol'
import { record } from '../../services/localEditor'
import { coord } from '../maps/geometry'
import { ability } from '../profiles/profile'
import { connect } from './api'

export const shapes = ['creature', 'sphere', 'cone', 'line', 'cube'] as const
export const coverText: Record<SuggestedCover, string> = {
  none: 'No cover', half: 'Half cover', threeQuarters: 'Three-quarters cover', total: 'Total cover · no sight',
}

export type AimSettings = {
  actor: string
  ability?: number
  shape: CombatAim['kind']
  target: string
  origin: MapCell
  feet: number
  facing: number
}

export function requestFor({ actor, ability, shape, target, origin, feet, facing }: AimSettings): TargetingRequest {
  let aim: CombatAim
  switch (shape) {
    case 'creature': aim = { kind: shape, combatantId: target }; break
    case 'sphere': aim = { kind: shape, origin, radiusFt: feet }; break
    case 'cube': aim = { kind: shape, origin, sizeFt: feet }; break
    case 'cone':
    case 'line': aim = { kind: shape, origin, lengthFt: feet, facing }; break
  }
  return { combatantId: actor, ...(ability === undefined ? {} : { ability }), aim }
}

export function checkedAbilities(data: unknown, view: CombatView): CombatAbilities {
  if (!record(data) || data.revision !== view.revision || !Array.isArray(data.combatants)
    || data.combatants.length !== view.combatants.length) throw new Error('Refresh combat to check the captured abilities.')
  const pending = new Set(view.combatants.map(c => c.id))
  const combatants = data.combatants.map((row: unknown) => {
    if (!record(row) || typeof row.combatantId !== 'string' || !pending.delete(row.combatantId)
      || !Array.isArray(row.abilities) || row.abilities.length > 16) throw new Error('Invalid ability list.')
    return { combatantId: row.combatantId, abilities: row.abilities.map(ability) }
  })
  return { revision: view.revision, combatants }
}

function measurement(data: Record<string, unknown>) {
  const { distanceFt, cover } = data
  if (typeof distanceFt !== 'number' || !Number.isSafeInteger(distanceFt) || distanceFt < 0 || distanceFt % 5
    || (cover !== 'none' && cover !== 'half' && cover !== 'threeQuarters' && cover !== 'total'))
    throw new Error('Invalid ruler measurement.')
  return { distanceFt, cover } satisfies Pick<SuggestedTarget, 'distanceFt' | 'cover'>
}

export function checkedPreview(data: unknown, view: CombatView, request: TargetingRequest): TargetingPreview {
  const floors = view.document.mapData.surfaces
  if (!record(data) || data.revision !== view.revision || !Array.isArray(data.cells) || data.cells.length > floors.length
    || !Array.isArray(data.targets) || data.targets.length > view.combatants.length
    || (request.ability === undefined ? data.inRange !== null : typeof data.inRange !== 'boolean'))
    throw new Error('Unexpected targeting preview. Refresh combat.')
  const available = new Set(floors.map(coord))
  const cells = data.cells.map((cell: unknown): MapCell => {
    if (!record(cell) || ![cell.x, cell.y, cell.z].every(Number.isSafeInteger)) throw new Error('Invalid target cell.')
    const at = { x: Number(cell.x), y: Number(cell.y), z: Number(cell.z) }
    if (!available.delete(coord(at))) throw new Error('Duplicate or unknown target cell.')
    return at
  })
  const roster = new Set(view.combatants.map(c => c.id))
  const targets = data.targets.map((t: unknown): SuggestedTarget => {
    if (!record(t) || typeof t.combatantId !== 'string' || !roster.delete(t.combatantId))
      throw new Error('Duplicate or unknown target.')
    return { combatantId: t.combatantId, ...measurement(t) }
  })
  if (request.aim.kind === 'creature' && (targets.length !== 1 || targets[0].combatantId !== request.aim.combatantId))
    throw new Error('Unexpected ruler target.')
  return { revision: view.revision, ...measurement(data), inRange: typeof data.inRange === 'boolean' ? data.inRange : null, cells, targets }
}

export async function fetchAbilities(view: CombatView) {
  const send = await connect()
  return checkedAbilities(await send('/api/v1/combats/' + view.id + '/abilities'), view)
}

export async function previewArea(view: CombatView, request: TargetingRequest) {
  const send = await connect()
  return checkedPreview(await send('/api/v1/combats/' + view.id + '/targeting', 'POST', request, view.revision), view, request)
}
