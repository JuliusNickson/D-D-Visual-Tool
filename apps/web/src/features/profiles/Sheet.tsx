import type { CharacterProfile, TokenEmblem } from '../../../../../shared/protocol'
import { modes, signed, stats } from './profile'

const shapes = {
  hawk: 'M50 72 38 86 42 59 21 67 30 56 12 49 27 47 8 26 34 35 49 49 55 40 65 39 58 46 74 32 94 23 80 45 92 43 76 56 82 64 58 58 62 85Z',
  stag: 'M45 86 37 61 20 49 34 50 19 41 10 20 25 36 23 14 32 37 43 44 40 22 48 44 52 44 60 22 57 44 68 37 77 14 75 36 90 20 81 41 66 50 80 49 63 61 55 86Z',
  wolf: 'M50 88 30 64 17 68 24 49 14 16 40 32 50 27 60 32 86 16 76 49 83 68 70 64Z M27 45 43 51 45 62Z M73 45 57 51 55 62Z M43 71 50 79 57 71Z',
  serpent: 'M32 80 Q80 76 48 62 Q4 48 34 24 L47 15 71 22 77 33 49 33 Q32 43 59 49 Q97 64 64 80 L39 87Z M49 22 59 26 54 28Z',
}
export function Emblem({ emblem }: { emblem: TokenEmblem }) {
  return <svg className={'emblem ' + emblem} viewBox="0 0 100 100" role="img" aria-label={emblem + ' emblem'}>
    <path d="M50 3 93 22 89 66 71 86 50 97 29 86 11 66 7 22Z" fill="var(--ink)" stroke="currentColor" strokeWidth="2"/>
    <path d={shapes[emblem]} fillRule="evenodd" transform="translate(9 8) scale(.82)" fill="currentColor"/>
  </svg>
}

export function Sheet({ profile: p }: { profile: CharacterProfile }) {
  return <article className="profile-sheet" aria-label="Profile details">
    <header>
      <Emblem emblem={p.emblem} />
      <div><div className="eyebrow">{p.kind === 'player' ? 'PLAYER' : 'ENEMY'} · {p.sizeCells} × {p.sizeCells} TOKEN</div>
        <h2>{p.name}</h2></div>
    </header>
    <div className="profile-vitals">
      <div><small>Max HP</small><strong>{p.maxHp}</strong></div>
      <div><small>Armor class</small><strong>{p.armorClass}</strong></div>
      <div><small>Walk speed</small><strong>{p.speeds.walk} ft</strong></div>
    </div>
    <dl className="profile-stats">{stats.map(key => <div key={key}>
      <dt>{key.toUpperCase()}</dt><dd>{signed(p.modifiers[key])}</dd></div>)}</dl>
    <div className="profile-modes">{modes.slice(1).map(key => p.speeds[key] > 0 &&
      <span key={key}>{key} {p.speeds[key]} ft</span>)}</div>
    <section><h3>Abilities</h3>
      {!p.abilities.length && <p>No abilities recorded.</p>}
      {p.abilities.map((a, i) => <div className="ability-line" key={i}>
        <div><strong>{a.name}</strong><small>{a.kind} · {a.rangeFt} ft</small></div>
        <span>{signed(a.attackBonus)} to hit</span>
        <span>{a.diceCount}d{a.dieSides}{a.damageBonus ? signed(a.damageBonus) : ''} {a.damageType}</span>
      </div>)}
    </section>
    <section><h3>Vulnerabilities</h3><p>{p.vulnerabilities.join(' · ') || 'None'}</p></section>
    <section><h3>Immunities</h3><p>{p.immunities.join(' · ') || 'None'}</p></section>
    <section><h3>Resistances</h3><p>{p.resistances.join(' · ') || 'None'}</p></section>
    <section><h3>Notes &amp; references</h3><p>{p.notes || 'No notes yet.'}</p>
      {p.aurora && <small>Aurora · {p.aurora}</small>}
      {p.obsidian && <small>Obsidian · {p.obsidian}</small>}
    </section>
  </article>
}
