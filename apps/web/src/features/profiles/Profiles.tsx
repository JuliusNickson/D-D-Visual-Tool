import { useRef, useState } from 'react'
import type { CharacterProfile } from '../../../../../shared/protocol'
import { exampleProfiles } from '../../../../../shared/profiles'
import { downloadProfile, readProfile } from './profile'
import { Emblem, Sheet } from './Sheet'
import './profiles.css'

export default function Profiles() {
  const [profile, select] = useState(exampleProfiles[0])
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const items = exampleProfiles.filter(p => p.name.toLowerCase().includes(search.trim().toLowerCase()))
  function open(p: CharacterProfile) {
    setError('')
    select(p)
  }
  async function load(input?: File) {
    if (!input) return
    setReading(true)
    try { open(await readProfile(input)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Cannot open profile.') }
    finally { setReading(false) }
  }
  return <div className="profiles">
    <header className="profile-head">
      <div><div className="eyebrow">ROSTER</div><h1>Character profiles</h1></div>
      <div className="profile-actions">
        <input ref={file} hidden type="file" aria-label="Profile file" accept=".json,application/json"
          onChange={e => { void load(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} />
        <button disabled={reading} onClick={() => file.current?.click()}>Import JSON</button>
        <button onClick={() => downloadProfile(profile)}>Export JSON</button>
      </div>
    </header>
    {error && <p role="alert">{error}</p>}
    <div className="profile-layout">
      <div className="profile-list">
        <input type="search" aria-label="Find a profile" placeholder="Find a profile" value={search} onChange={e => setSearch(e.target.value)}/>
        <h3>Examples</h3>
        {!items.length && <p>No matching profiles.</p>}
        {items.map(p => <button key={p.name} disabled={reading} aria-pressed={p === profile} onClick={() => open(p)}>
          <Emblem emblem={p.emblem}/><span>{p.name}<small>{p.kind} · {p.maxHp} HP</small></span>
        </button>)}
      </div>
      <div><div className="profile-actions"><small role="status">{exampleProfiles.includes(profile)
        ? 'Example · Read only' : 'Imported preview · Unsaved'}</small></div>
        <Sheet profile={profile}/></div>
    </div>
  </div>
}
