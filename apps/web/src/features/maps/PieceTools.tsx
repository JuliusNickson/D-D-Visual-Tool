import { useState } from 'react'
import type { MapCell } from '../../../../../shared/protocol'
import { anchor, catalog, coord, directions, facingOf, isPiece, kindOf, type Brush, type Facing, type Item } from './geometry'

export function Palette({ tool, choose, locked }: {
  tool: Brush; choose: (tool: Brush) => void; locked: boolean
}) {
  const [query, setQuery] = useState('')
  const matches = catalog.filter(t => t.toLowerCase().includes(query.toLowerCase().trim()))
  return <div className="library palette" role="group" aria-label="Object tools">
    <div className="eyebrow">Map pieces</div>
    <input type="search" aria-label="Filter pieces" placeholder="Find a piece" value={query}
      onChange={e => setQuery(e.target.value)} />
    <div className="piece-list">
      {matches.map(piece => <button key={piece} type="button" disabled={locked}
        aria-pressed={tool === piece} onClick={() => choose(piece)}>{piece}</button>)}
    </div>
    {!matches.length && <small>No matching pieces.</small>}
  </div>
}

export function Inspector({ tool, selected, choices, select, facing, turn, label, setLabel,
  move, remove, update, cancel, locked, target }: {
  tool: Brush; selected?: Item; choices: Item[]; select: (i: Item) => void
  facing: Facing; turn: () => void; label: string; setLabel: (label: string) => void
  move: (item: Item) => void; remove: (item: Item) => void; update: (item: Item) => void
  cancel: () => void; locked: boolean; target: MapCell
}) {
  const placing = isPiece(tool)
  const item = tool === 'Select' ? selected : undefined
  const angle = item ? facingOf(item) : facing
  return <div className="library inspector">
    <div className="eyebrow">{placing ? (selected ? 'Moving' : 'Placing') : 'Inspector'}</div>
    <fieldset disabled={locked}>
      {!!choices.length && tool === 'Select' && <label>Items here
        <select value={item?.id ?? ''} onChange={e => {
          const next = choices.find(i => i.id === e.target.value)
          if (next) select(next)
        }}>
          {choices.map(i => <option key={i.id} value={i.id}>{kindOf(i)} · {directions[facingOf(i)]}</option>)}
        </select>
      </label>}
      <strong>{item ? kindOf(item) : tool}</strong>
      <span>({coord(item ? anchor(item) : target)})</span>
      {(placing || item) && <>
        <small>Facing {directions[angle]}</small>
        <button onClick={turn} title="F">Rotate object</button>
      </>}
      {(tool === 'Spawn' || (item && 'label' in item)) && <label>Start label
        <input value={label} maxLength={60} onChange={e => setLabel(e.target.value)} />
      </label>}
      {item && 'label' in item && <button disabled={label.trim() === item.label}
        onClick={() => update({ ...item, label: label.trim() })}>Rename start</button>}
      {item && 'side' in item && <>
        <small>Initial state · {item.state}</small>
        <button onClick={() => update({ ...item, state: item.kind === 'door'
          ? (item.state === 'closed' ? 'open' : 'closed') : (item.state === 'broken' ? 'intact' : 'broken') })}>
          {item.kind === 'door' ? (item.state === 'closed' ? 'Open door' : 'Close door')
            : (item.state === 'broken' ? 'Repair wall' : 'Break wall')}
        </button>
        <button onClick={() => update(item.kind === 'wall'
          ? { ...item, kind: 'door', state: 'closed' } : { ...item, kind: 'wall', state: 'intact' })}>
          Replace with {item.kind === 'wall' ? 'door' : 'wall'}
        </button>
      </>}
      {item && 'lower' in item && <small>Upper landing ({coord(item.upper)})</small>}
      {item && <>
        <button onClick={() => move(item)}>Move object</button>
        <button className="danger" onClick={() => remove(item)}>Delete object</button>
      </>}
      {selected && <button onClick={cancel}>{placing ? 'Cancel move' : 'Clear selection'}</button>}
      {!selected && !placing && <small>{tool === 'Select' ? 'Pick a piece or its supporting cell.' :
        'Select a piece to change its state, move it or delete it.'}</small>}
      {placing && <small>{tool === 'Wall' || tool === 'Door' ? 'Point at a cell edge or use F and Enter.' :
        tool === 'Stairs' || tool === 'Ramp' ? 'Start on the lower landing. Leave one square clear between landings.' :
          'Click a cell or press Enter to place.'}</small>}
    </fieldset>
  </div>
}
