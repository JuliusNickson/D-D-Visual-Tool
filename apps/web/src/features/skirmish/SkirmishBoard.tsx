import { useMemo, type ReactNode } from 'react'
import type { MapCell, MapTemplate, ProfileKind } from '../../../../../shared/protocol'
import { BattlefieldView, type TileTool } from '../../engine/Battlefield'
import type { SceneToken } from '../../engine/sceneData'
import { templateScene } from '../../engine/templateScene'
import { TileHighlight } from '../../engine/TileHighlight'
import { isTavern } from '../maps/tavern'
import { BlockedMark } from '../walks/WalkOverlay'
import { covers, side, type Space } from './roster'

export type Piece = Space & {
  id: string
  label: string
  kind: ProfileKind
  /** Confirmed cells to walk once. An empty list places the creature directly. */
  route?: readonly MapCell[]
}

/** Draws a map and its creatures at full size. Tile input belongs to the caller. */
export function SkirmishBoard({ document, level, pieces, selected, problems, aim, chosen, notice, starts = false, tool }: {
  document: MapTemplate
  level: number | null
  pieces: readonly Piece[]
  selected: string | null
  /** Creatures without enough room. */
  problems?: ReadonlySet<string>
  aim: (Space & { blocked: boolean }) | null
  chosen?: (Space & { blocked: boolean }) | null
  notice: string
  /** Show the map's suggested starts. */
  starts?: boolean
  tool: Omit<TileTool, 'overlay'> & { overlay?: ReactNode }
}) {
  const tavern = useMemo(() => isTavern(document), [document])
  const base = useMemo(() => templateScene(document, level, tavern), [document, level, tavern])
  const scene = useMemo(() => {
    const tokens = pieces.map((p): SceneToken => ({
      id: p.id, name: p.label, team: p.kind === 'player' ? 'ally' : 'enemy', role: side(p.kind), cell: p.at, size: p.sizeCells, route: p.route,
      facingYaw: 0, assetId: 'token_base_generic', controllable: false, hidden: level !== null && level !== p.at.z,
    }))
    // A start marker under a creature would hide its name.
    const spawns = base.template?.spawns.filter(s => starts && !pieces.some(p => covers(p, s.at))) ?? []
    return { ...base, notice, tokens, template: base.template && { ...base.template, spawns } }
  }, [base, level, notice, pieces, starts])
  const shown = (at: MapCell) => level === null || at.z === level
  const current = pieces.find(p => p.id === selected)
  return <BattlefieldView scene={scene} tool={{ ...tool, overlay: <group userData={{ gameplay: 'ignore' }}>
    {tool.overlay}
    {current && shown(current.at) && <TileHighlight cell={current.at} size={current.sizeCells} tone="selected" />}
    {chosen && shown(chosen.at) && <>
      <TileHighlight cell={chosen.at} size={chosen.sizeCells} tone="selected" />
      {chosen.blocked && <BlockedMark cell={chosen.at} size={chosen.sizeCells} />}
    </>}
    {pieces.filter(p => problems?.has(p.id) && shown(p.at)).map(p => <BlockedMark key={p.id} cell={p.at} size={p.sizeCells} onTop />)}
    {aim && shown(aim.at) && <>
      <TileHighlight cell={aim.at} size={aim.sizeCells} tone="hover" />
      {aim.blocked && <BlockedMark cell={aim.at} size={aim.sizeCells} />}
    </>}
  </group> }} />
}
