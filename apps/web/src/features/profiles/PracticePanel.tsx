import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { PracticeDamage, SavedProfile } from '../../../../../shared/protocol'
import type { ProfileLibrary } from './library'
import { Emblem } from './Sheet'

const shortcut = 'vtt.practice'
function previous(id: string) {
  try {
    const [source, key] = sessionStorage.getItem(shortcut)?.split('/') ?? []
    return source === id ? key : undefined
  } catch { return undefined }
}

export function PracticePanel({ api, saved, disabled }: { api: ProfileLibrary; saved: SavedProfile; disabled: boolean }) {
  const [key, setKey] = useState(() => previous(saved.id))
  const [amount, setAmount] = useState('5')
  const client = useQueryClient()
  const query = useQuery({
    queryKey:['practice', saved.id, key], enabled:!!key, retry:false, gcTime:0, refetchOnWindowFocus:false,
    queryFn: () => api.practice(saved.id, key ?? ''),
  })
  const pair = query.isError ? undefined : query.data
  const change = useMutation({
    retry:false, networkMode:'always',
    mutationFn: async (attack: PracticeDamage | null) => {
      if (!attack) return api.startPractice(saved)
      if (!pair) throw new Error('Open practice first.')
      return api.damage(pair, attack)
    },
    onSuccess: data => {
      client.setQueryData(['practice', saved.id, data.id], data)
      setKey(data.id)
      try { sessionStorage.setItem(shortcut, saved.id + '/' + data.id) } catch { /* Optional tab shortcut. */ }
    },
  })
  const busy = disabled || change.isPending || query.isFetching
  const valid = Number.isInteger(Number(amount)) && Number(amount) >= 1 && Number(amount) <= 99999
  return <section className="practice" aria-label="Practice">
    <div className="profile-actions">
      <div><h3>Practice</h3>
        <small>{pair ? pair.name + ' · Profile revision ' + pair.profileRevision
          : 'Try damage on two independent copies.'}</small></div>
      {key && <button disabled={busy} onClick={() => { change.reset(); void query.refetch() }}>Refresh practice</button>}
      <button disabled={busy} onClick={() => {
        if (window.confirm('Spawn two copies from revision ' + saved.revision +
          '? This replaces the previous practice pair across local tabs.')) change.mutate(null)
      }}>{pair ? 'Restart practice' : 'Start practice'}</button>
    </div>
    {change.error && <p role="alert">{change.error.message}</p>}
    {query.error && !change.error && <p role="alert">{query.error.message}</p>}
    {pair && <>
      <div className="profile-actions damage-input">
        <label>Final damage<input type="number" min={1} max={99999} required value={amount}
          onChange={e => setAmount(e.target.value)}/></label>
        <small>{valid ? 'Apply after resistances. Saved stats stay unchanged.' : 'Enter a whole number from 1 to 99,999.'}</small>
      </div>
      <div className="practice-pair">
        {pair.fighters.map((fighter, i) => {
          const label = i === 0 ? 'A' : 'B'
          return <div key={fighter.id} className="practice-fighter">
            <div className="profile-actions"><Emblem emblem={pair.emblem}/>
              <span role="status" aria-label={'HP ' + label}>{label} · {fighter.currentHp} / {pair.maxHp} HP</span></div>
            <progress aria-label={'Health ' + label} max={pair.maxHp} value={fighter.currentHp}/>
            <button disabled={busy || !valid || !fighter.currentHp || !!change.error}
              onClick={() => change.mutate({targetId:fighter.id, amount:Number(amount)})}>
              {fighter.currentHp ? 'Damage ' + label : label + ' is at zero HP'}</button>
          </div>
        })}
      </div>
    </>}
  </section>
}
