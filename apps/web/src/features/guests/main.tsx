import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { Guest } from './Guest'
import { id, object } from './check'
import '../../styles.css'
import './rooms.css'

export function Join() {
  const [session, setSession] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const room = location.hash.slice(1)
  const path = '/api/v1/guest/' + room
  if (session) return <Guest path={path} session={session} leave={() => setSession('')} />
  return (
    <main className="join-room">
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          const form = event.currentTarget
          const invite = String(new FormData(form).get('invite')).trim()
          setBusy(true)
          setError('')
          try {
            const response = await fetch(path + '/join', {
              method: 'POST',
              credentials: 'omit',
              redirect: 'error',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ invite }),
              signal: AbortSignal.timeout(8000),
            })
            const result: unknown = await response.json()
            if (
              !response.ok ||
              !object(result) ||
              typeof result.session !== 'string' ||
              !/^[a-f0-9]{64}$/.test(result.session)
            )
              throw Error()
            form.reset()
            setSession(result.session)
          } catch {
            setError('Could not join. Check the room and code, or request a fresh invitation.')
          } finally {
            setBusy(false)
          }
        }}
      >
        <div className="eyebrow">TACTICAL TABLETOP</div>
        <h1>Join combat</h1>
        {id(room) ? (
          <>
            <label>
              Invitation code
              <input name="invite" type="password" required autoComplete="off" maxLength={80} />
            </label>
            <button disabled={busy}>{busy ? 'Joining…' : 'Join room'}</button>
            <p>Keep this tab open. Reloading requires a new invitation.</p>
          </>
        ) : (
          <p>Open the room link from your DM.</p>
        )}
        {error && <p role="alert">{error}</p>}
      </form>
    </main>
  )
}
window.addEventListener('hashchange', () => location.reload())
createRoot(document.getElementById('root')!).render(<Join />)
