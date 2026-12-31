import { type CharacterProfile, type ProfileAbility } from '../../../../../shared/protocol'
import { abilities, damageTypes, dice, emblems, kinds, modes, stats } from './profile'
import { Emblem } from './Sheet'

function Range({ label, value, min = 0, max, update }: {
  label: string; value: number; min?: number; max: number; update: (v: number) => void
}) {
  return <label>{label}<input required type="number" min={min} max={max}
    value={Number.isNaN(value) ? '' : value} onChange={e => update(e.target.valueAsNumber)} /></label>
}

function Choice<T extends string | number>({ label, value, options, update }: {
  label: string; value: T; options: T[]; update: (v: T) => void
}) {
  return <label>{label}<select value={value} onChange={e => update(options[e.currentTarget.selectedIndex])}>
    {options.map(v => <option value={v} key={v}>{v}</option>)}</select></label>
}

export function ProfileForm({ doc: p, change, disabled }: {
  doc: CharacterProfile; change: (doc: CharacterProfile) => void; disabled: boolean
}) {
  const set = (patch: Partial<CharacterProfile>) => change({ ...p, ...patch })
  const attack = (i: number, patch: Partial<ProfileAbility>) =>
    set({ abilities: p.abilities.map((a, j) => i === j ? { ...a, ...patch } : a) })
  return <fieldset disabled={disabled} className="profile-fields">
    <div className="profile-section">
      <div className="profile-row">
        <label className="long">Profile name<input autoFocus required maxLength={80} value={p.name} onChange={e => set({name:e.target.value})} /></label>
        <Choice label="Kind" value={p.kind} options={kinds} update={kind => set({kind})}/>
      </div>
      <div className="emblem-options" role="group" aria-label="Token emblem">
        {emblems.map(emblem => <button type="button" key={emblem} aria-pressed={emblem === p.emblem}
          onClick={() => set({emblem})}><Emblem emblem={emblem}/>{emblem}</button>)}
      </div>
      <div className="profile-row">
        <Range label="Max HP" value={p.maxHp} min={1} max={99999} update={maxHp => set({maxHp})}/>
        <Range label="Armor class" value={p.armorClass} min={1} max={100} update={armorClass => set({armorClass})}/>
        <Choice label="Token width (cells)" value={p.sizeCells} options={[1,2,3,4]} update={sizeCells => set({sizeCells})}/>
      </div>
    </div>
    <div className="profile-section">
      <h3>Modifiers</h3>
      <div className="profile-row compact">{stats.map(k => <Range key={k} label={k.toUpperCase()}
        min={-30} max={30} value={p.modifiers[k]} update={v => set({modifiers:{...p.modifiers, [k]:v}})}/>)}</div>
      <h3>Speeds in feet</h3>
      <div className="profile-row compact">{modes.map(k => <Range key={k} label={k[0].toUpperCase()+k.slice(1)} max={1000}
        value={p.speeds[k]} update={v => set({speeds:{...p.speeds, [k]:v}})}/>)}</div>
    </div>
    <div className="profile-section">
      <h3>Attacks and spells</h3>
      {p.abilities.map((a,i) => <fieldset key={i} className="profile-ability">
        <legend>Ability {i + 1}</legend>
        <div className="profile-row">
          <label className="long">Ability name<input required maxLength={60} value={a.name} onChange={e => attack(i,{name:e.target.value})}/></label>
          <Choice label="Type" value={a.kind} options={abilities} update={kind => attack(i,{kind})}/>
          <Range label="Range (ft)" value={a.rangeFt} max={2000} update={rangeFt => attack(i,{rangeFt})}/>
          <Range label="Attack bonus" value={a.attackBonus} min={-100} max={100} update={attackBonus => attack(i,{attackBonus})}/>
        </div>
        <div className="profile-row">
          <Range label="Dice count" value={a.diceCount} min={1} max={100} update={diceCount => attack(i,{diceCount})}/>
          <Choice label="Die sides" value={a.dieSides} options={dice} update={dieSides => attack(i,{dieSides})}/>
          <Range label="Damage bonus" value={a.damageBonus} min={-100} max={100} update={damageBonus => attack(i,{damageBonus})}/>
          <Choice label="Damage type" value={a.damageType} options={damageTypes} update={damageType => attack(i,{damageType})}/>
        </div>
        <button type="button" className="remove" onClick={() => set({abilities:p.abilities.filter((_,j) => j !== i)})}>Remove ability {i + 1}</button>
      </fieldset>)}
      <button type="button" disabled={p.abilities.length >= 16} onClick={() => set({abilities:[...p.abilities,
        {name:'',kind:'melee',rangeFt:5,attackBonus:0,diceCount:1,dieSides:6,damageBonus:0,damageType:'slashing'}]})}>Add ability</button>
    </div>
    {(['resistances', 'vulnerabilities', 'immunities'] as const).map(key =>
      <div key={key} className="profile-section" role="group" aria-label={key}>
        <h3>{key[0].toUpperCase() + key.slice(1)}</h3>
        <div className="profile-actions">{damageTypes.map(type => {
          const has = p[key].includes(type)
          return <button key={type} type="button" aria-pressed={has}
            onClick={() => set({ [key]: has ? p[key].filter(r => r !== type) : [...p[key], type] })}>
            {has && <span aria-hidden="true">✓ </span>}{type}
          </button>
        })}</div>
      </div>)}
    <div className="profile-section">
      <label>Notes and backstory<textarea maxLength={2000} rows={4} value={p.notes} onChange={e => set({notes:e.target.value})}/></label>
      <div className="profile-row">
        <label>Aurora label<input maxLength={120} value={p.aurora} onChange={e => set({aurora:e.target.value})}/></label>
        <label>Obsidian label<input maxLength={120} value={p.obsidian} onChange={e => set({obsidian:e.target.value})}/></label>
      </div>
      <small>Use plain labels. Notes and labels are included in exported files.</small>
    </div>
  </fieldset>
}
