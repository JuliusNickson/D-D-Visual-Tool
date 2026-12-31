import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { CombatView, MapCell } from '../../../../../shared/protocol'
import { coord } from '../maps/geometry'
import { covers, spaceOf } from '../skirmish/roster'
import { fetchAbilities, previewArea, requestFor, type AimSettings } from './targeting'

type Tool = AimSettings & { turn: string; edits: Map<string, boolean>; recipient?: { id: string; revision: number } }
const options = { retry: false, gcTime: 0, staleTime: Infinity, networkMode: 'always' } as const

export function useTargeting(view: CombatView, selected: string, locked: boolean) {
  const { id, revision, phase, current, round, combatants } = view
  // Preserve DM edits across HP changes, but never carry them onto a moved roster.
  const turn = [id, phase, round, current, ...combatants.map(c => coord(c.position))].join(':')
  const [state, set] = useState<Tool | null>(null)
  const tool = state?.turn === turn ? state : null
  const actor = combatants.find(c => c.id === tool?.actor)
  const request = tool && requestFor(tool)
  const enabled = !!tool && !locked
  const abilities = useQuery({ ...options, queryKey: ['combat-abilities', id, revision],
    enabled, queryFn: () => fetchAbilities(view) })
  const preview = useQuery({ ...options, queryKey: ['combat-targeting', id, revision, request],
    enabled: enabled && !!abilities.data,
    queryFn: () => {
      if (!request) throw new Error('Choose a target.')
      return previewArea(view, request)
    } })
  const result = enabled && preview.isSuccess && !preview.isFetching ? preview.data : null
  const targets = combatants.filter(c => result &&
    (tool?.edits.get(c.id) ?? result.targets.some(t => t.combatantId === c.id)))

  function toggle() {
    if (tool) return set(null)
    const actor = current ?? selected
    const target = selected !== actor ? selected : combatants.find(c => c.id !== actor)?.id ?? actor
    const origin = combatants.find(c => c.id === actor)?.position
    if (!origin) return
    set({ turn, actor, target, origin, shape: 'creature', facing: 0, feet: 15, edits: new Map() })
  }
  function change(patch: Partial<AimSettings>) {
    if (tool && !locked) set({ ...tool, ...patch, edits: new Map(), recipient: undefined })
  }
  const directional = tool?.shape === 'line' || tool?.shape === 'cone'
  function rotate(step: number) {
    if (tool && directional) change({ facing: (tool.facing + step + 8) % 8 })
  }
  function pick(at: MapCell | null) {
    if (!at || !tool) return
    if (tool.shape !== 'creature') return change({ origin: at })
    const target = combatants.find(c => covers(spaceOf(c), at))
    if (target) change({ target: target.id })
  }
  function edit(id: string, on: boolean) {
    if (tool && result) set({ ...tool, edits: new Map(tool.edits).set(id, on), recipient: undefined })
  }
  function inspect(id: string) {
    if (tool && targets.some(c => c.id === id)) set({ ...tool, recipient: { id, revision } })
  }
  return { tool, actor, change, toggle, rotate, directional, pick, edit, inspect, result, targets,
    recipient: result && tool?.recipient?.revision === revision && tool.recipient.id === selected ? selected : null,
    abilities: abilities.data?.combatants.find(c => c.combatantId === tool?.actor)?.abilities ?? [],
    error: abilities.error ?? preview.error,
    retry: () => abilities.error ? void abilities.refetch() : void preview.refetch() }
}

export type Targeting = ReturnType<typeof useTargeting>
