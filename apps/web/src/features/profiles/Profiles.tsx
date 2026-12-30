import { useEffect, useRef, useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query'
import type { CharacterProfile, SavedProfile } from '../../../../../shared/protocol'
import { exampleProfiles } from '../../../../../shared/profiles'
import { blank, downloadProfile, readProfile } from './profile'
import { Emblem, Sheet } from './Sheet'
import { ProfileForm } from './ProfileForm'
import { profileLibrary } from './library'
import { PracticePanel } from './PracticePanel'
import './profiles.css'

type Action = { kind: 'open'; id: string } | { kind: 'save' | 'copy' | 'delete' }
const options = { retry:false, gcTime:0, networkMode:'always' } as const

export default function Profiles() {
  const [profile, select] = useState(exampleProfiles[0])
  const [saved, setSaved] = useState<SavedProfile>()
  const [original, setOriginal] = useState<SavedProfile>()
  const [draft, edit] = useState<CharacterProfile>()
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const workspace = useRef<HTMLDivElement>(null)
  const session = useQuery({ ...options, queryKey:['profile-session'], queryFn:profileLibrary, staleTime:Infinity })
  const api = session.data
  const list = useInfiniteQuery({
    ...options, queryKey:['profile-list'], initialPageParam:null as string | null, enabled:!!api,
    queryFn: ({ pageParam }) => {
      if (!api) throw new Error('Connect to the local library.')
      return api.list(pageParam)
    },
    getNextPageParam: p => p.nextCursor,
  })
  const matches = (p: { name:string }) => p.name.toLowerCase().includes(search.trim().toLowerCase())
  const items = exampleProfiles.filter(matches)
  const library = list.data?.pages.flatMap(p => p.items).filter(matches) ?? []
  function open(p: CharacterProfile, entry?: SavedProfile) {
    setError('')
    select(p)
    setSaved(entry)
    edit(undefined)
  }
  function report(e: unknown) {
    setError(e instanceof Error ? e.message : 'Cannot open profile.')
    workspace.current?.scrollIntoView({ block: 'start' })
  }
  const action = useMutation({
    ...options,
    mutationFn: async (a: Action) => {
      if (!api) throw new Error('Connect to the local library.')
      if (a.kind === 'open') return api.open(a.id)
      if (a.kind === 'delete' && saved) {
        await api.remove(saved)
        return null
      }
      if (!draft) throw new Error('Open an editable profile first.')
      return api.save(draft, a.kind === 'save' ? original : undefined)
    },
    onSuccess: (result,a) => {
      if (result) open(result.document, result)
      else open(exampleProfiles[0])
      if (a.kind !== 'open') {
        setSearch('')
        void list.refetch()
      }
      workspace.current?.scrollIntoView({ block:'start' })
    },
    onError: report,
  })
  const busy = reading || action.isPending
  function allowDiscard() {
    return !draft || window.confirm('Discard unsaved profile edits?')
  }
  function run(a: Action) {
    if (busy || (a.kind === 'open' && !allowDiscard())) return
    if (a.kind === 'delete' && !window.confirm('Delete the saved profile “' + profile.name + '”?')) return
    setError('')
    action.mutate(a)
  }
  function start(doc: CharacterProfile, base?: SavedProfile) {
    if (!allowDiscard()) return
    setError('')
    setOriginal(base)
    edit(doc)
  }
  async function load(input?: File) {
    if (!input) return
    setReading(true)
    try {
      const parsed = await readProfile(input)
      if (allowDiscard()) open(parsed)
    } catch (e) { report(e) }
    finally { setReading(false) }
  }
  useEffect(() => {
    if (!draft) return
    const unload = (event: BeforeUnloadEvent) => event.preventDefault()
    function follow(event: MouseEvent) {
      if (event.target instanceof Element && event.target.closest('a[href]') &&
        !window.confirm('Discard unsaved profile edits?')) event.preventDefault()
    }
    window.addEventListener('beforeunload', unload)
    document.addEventListener('click', follow, true)
    return () => {
      window.removeEventListener('beforeunload', unload)
      document.removeEventListener('click', follow, true)
    }
  }, [draft])
  const state = saved ? 'Local DM · Revision ' + saved.revision :
    exampleProfiles.includes(profile) ? 'Example · Read only' : 'Imported preview · Unsaved'
  const controls = <div className="profile-actions">
    <button className="gold" disabled={busy || !api}>Save</button>
    {original && <button type="button" disabled={busy || !api} onClick={() => run({ kind:'copy' })}>Save as copy</button>}
    {original && <button type="button" disabled={busy || !api} onClick={() => run({ kind:'open', id:original.id })}>Reload</button>}
    <button type="button" disabled={busy} onClick={() => {
      if (allowDiscard()) { setError(''); edit(undefined) }
    }}>Cancel</button>
  </div>
  return <div className="profiles">
    <header className="profile-head">
      <div><div className="eyebrow">ROSTER</div><h1>Character profiles</h1></div>
      <div className="profile-actions">
        <input ref={file} hidden type="file" aria-label="Profile file" accept=".json,application/json"
          onChange={e => { void load(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} />
        <button disabled={busy} onClick={() => file.current?.click()}>Import JSON</button>
        <button disabled={busy} onClick={() => {
          try { downloadProfile(draft ?? profile); setError('') } catch (e) { report(e) }
        }}>Export JSON</button>
        <button className="gold" disabled={busy} onClick={() => start(blank())}>New profile</button>
      </div>
    </header>
    <div className="profile-layout">
      <div className="profile-list">
        <input type="search" aria-label="Find a profile" placeholder="Find a profile" value={search} onChange={e => setSearch(e.target.value)}/>
        <h3>Examples</h3>
        {!items.length && !library.length && <p>No matching profiles.</p>}
        {items.map(p => <button key={p.name} disabled={busy} aria-pressed={!draft && p === profile}
          onClick={() => { if (allowDiscard()) open(p) }}>
          <Emblem emblem={p.emblem}/><span>{p.name}<small>{p.kind} · {p.maxHp} HP</small></span>
        </button>)}
        <h3>Saved profiles</h3>
        {session.isPending && <small>Connecting…</small>}
        {!api && !session.isPending && <>
          <small>Local library offline. Export a file to keep your work.</small>
          <button disabled={busy} onClick={() => session.refetch()}>Reconnect</button>
        </>}
        {api && <>
          {list.error && <p role="alert">{list.error.message}</p>}
          {list.isSuccess && !library.length && <small>{search ? 'No saved matches.' : 'No saved profiles yet.'}</small>}
          {library.map(item => <button key={item.id} disabled={busy} aria-pressed={(draft ? original : saved)?.id === item.id}
            onClick={() => run({kind:'open', id:item.id})}>
            <Emblem emblem={item.emblem}/><span>{item.name}<small>{item.kind} · Revision {item.revision}</small></span>
          </button>)}
          {list.hasNextPage && <button disabled={list.isFetching} onClick={() => list.fetchNextPage()}>Load more</button>}
          <button disabled={list.isFetching || busy} onClick={() => { void session.refetch().then(() => list.refetch()) }}>Refresh library</button>
        </>}
      </div>
      <div ref={workspace} className="profile-workspace">
        {error && <p role="alert">{error}</p>}
        {draft ? <form onSubmit={e => { e.preventDefault(); run({kind:'save'}) }}>
          <div className="profile-actions">
            <small role="status">{original ? 'Revision ' + original.revision : 'New profile'} · Unsaved changes</small>
            {controls}
          </div>
          <ProfileForm doc={draft} change={edit} disabled={busy}/>
          <button className="gold" disabled={!api || busy}>Save profile</button>
        </form> : <>
          <div className="profile-actions">
            <small role="status">{state}</small>
            <button disabled={busy} onClick={() => start(profile, saved)}>{saved ? 'Edit' : 'Edit copy'}</button>
            {saved && <button disabled={busy} onClick={() => start({...profile, name:[...profile.name].slice(0,75).join('')+' copy'})}>Duplicate</button>}
            {saved && <button className="remove" disabled={busy || !api} onClick={() => run({kind:'delete'})}>Delete</button>}
          </div>
          {api && saved && <PracticePanel key={saved.id} api={api} saved={saved} disabled={busy}/>}
          <Sheet profile={profile}/>
        </>}
      </div>
    </div>
  </div>
}
