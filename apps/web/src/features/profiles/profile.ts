import {
  PROFILE_VERSION, MAX_PROFILE_BYTES, type CharacterProfile, type ProfileAbility, type DamageKind,
  type TokenEmblem, type AbilityKind, type ProfileKind,
} from '../../../../../shared/protocol'

export const emblems: TokenEmblem[] = ['hawk', 'stag', 'wolf', 'serpent']
export const kinds: ProfileKind[] = ['player', 'enemy']
export const abilities: AbilityKind[] = ['melee', 'ranged', 'spell']
export const damageTypes: DamageKind[] = ['acid','bludgeoning','cold','fire','force','lightning',
  'necrotic','piercing','poison','psychic','radiant','slashing','thunder']
export const dice = [4, 6, 8, 10, 12, 20, 100]
export const modes = ['walk', 'fly', 'swim', 'climb', 'burrow'] as const
export const stats = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const
export const signed = (n: number) => n >= 0 ? '+' + n : String(n)

function fields(value: unknown, keys: string[], label: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length || keys.some(k => !Object.hasOwn(value, k)))
    throw new Error(label + ' has missing or unknown fields.')
}

function option<T extends number | string>(v: unknown, choices: T[], label: string) {
  const value = choices.find(c => c === v)
  if (value === undefined) throw new Error('Unknown ' + label + '.')
  return value
}
function integer(v: unknown, min: number, max: number, label: string) {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw new Error(label + ' must be a whole number from ' + min + ' to ' + max + '.')
  return v
}
function text(v: unknown, max: number, label: string, optional = false) {
  if (typeof v !== 'string' || (v !== '' && !v.trim()) || (!optional && !v)
    || [...v].length > max || /[\p{Cc}\p{Cs}]/u.test(v))
    throw new Error('Check ' + label + ' (up to ' + max + ' printable characters).')
  return v.trim()
}
function reference(v: unknown) {
  const s = text(v, 120, 'reference', true)
  if (/[:/\\]|\.\./.test(s)) throw new Error('Enter a note label without a URL or path.')
  return s
}
export function ability(a: unknown, i: number): ProfileAbility {
  const id = 'Ability ' + (i + 1)
  fields(a, ['name','kind','rangeFt','attackBonus','diceCount','dieSides','damageBonus','damageType'], id)
  return {
    name: text(a.name,60,id + ' name'), kind: option(a.kind, abilities, 'ability kind'),
    rangeFt: integer(a.rangeFt,0,2000,id + ' range'), attackBonus: integer(a.attackBonus,-100,100,id + ' attack bonus'),
    diceCount: integer(a.diceCount,1,100,id + ' dice count'), dieSides: option(a.dieSides,dice,'damage die'),
    damageBonus: integer(a.damageBonus,-100,100,id + ' damage bonus'),
    damageType: option(a.damageType,damageTypes,'damage type'),
  }
}
export function checkedProfile(value: unknown): CharacterProfile {
  // Older v1 profiles only defined resistances.
  if (value && typeof value === 'object' && !Array.isArray(value))
    value = { vulnerabilities: [], immunities: [], ...value }
  fields(value, ['schemaVersion','name','kind','emblem','sizeCells','armorClass','maxHp','speeds','modifiers',
    'abilities','resistances','vulnerabilities','immunities','notes','aurora','obsidian'], 'Profile')
  if (value.schemaVersion !== PROFILE_VERSION) throw new Error('Unsupported profile version.')
  const { speeds, modifiers, notes } = value
  fields(speeds, [...modes], 'Speeds')
  fields(modifiers, [...stats], 'Modifiers')
  if (!Array.isArray(value.abilities) || value.abilities.length > 16)
    throw new Error('Provide up to 16 abilities.')
  const defenses = (types: unknown) => {
    const chosen = new Set<DamageKind>()
    if (!Array.isArray(types) || types.length > damageTypes.length) throw new Error('Invalid damage defenses.')
    return types.map((r: unknown) => {
      const type = option(r, damageTypes, 'damage type')
      if (chosen.has(type)) throw new Error('Choose each damage type only once per defense list.')
      chosen.add(type)
      return type
    })
  }
  if (typeof notes !== 'string' || [...notes].length > 2000 || /[\p{Cc}\p{Cs}]/u.test(notes.replaceAll('\n','')))
    throw new Error('Notes allow up to 2,000 characters and line breaks.')
  const speed = (key: string) => integer(speeds[key],0,1000,key + ' speed')
  const mod = (key: string) => integer(modifiers[key],-30,30,key.toUpperCase())
  return {
    schemaVersion: PROFILE_VERSION, name: text(value.name,80,'name'), kind: option(value.kind,kinds,'profile type'),
    emblem: option(value.emblem,emblems,'emblem'), sizeCells: integer(value.sizeCells,1,4,'Token width'),
    armorClass: integer(value.armorClass,1,100,'Armor class'), maxHp: integer(value.maxHp,1,99999,'Max HP'),
    speeds: { walk:speed('walk'), fly:speed('fly'), swim:speed('swim'), climb:speed('climb'), burrow:speed('burrow') },
    modifiers: { str:mod('str'), dex:mod('dex'), con:mod('con'), int:mod('int'), wis:mod('wis'), cha:mod('cha') },
    abilities: value.abilities.map(ability),
    resistances: defenses(value.resistances), vulnerabilities: defenses(value.vulnerabilities),
    immunities: defenses(value.immunities),
    notes, aurora: reference(value.aurora), obsidian: reference(value.obsidian),
  }
}

export async function readProfile(file: Blob) {
  if (file.size > MAX_PROFILE_BYTES) throw new Error('File exceeds the 32 KiB profile limit.')
  let parsed: unknown
  try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())) }
  catch { throw new Error('Choose a valid UTF-8 profile JSON file.') }
  return checkedProfile(parsed)
}

export function downloadProfile(profile: CharacterProfile) {
  const json = JSON.stringify(checkedProfile(profile), null, 2)
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'profile.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function blank(): CharacterProfile {
  return {
    schemaVersion: PROFILE_VERSION, name: '', kind: 'player', emblem: 'stag',
    sizeCells: 1, armorClass: 10, maxHp: 10,
    modifiers: { str:0, dex:0, con:0, int:0, wis:0, cha:0 },
    speeds: { walk:30, climb:0, swim:0, fly:0, burrow:0 },
    abilities: [], resistances: [], vulnerabilities: [], immunities: [], notes: '', aurora: '', obsidian: '',
  }
}
