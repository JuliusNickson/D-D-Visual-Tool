import { lazy, Suspense } from 'react'
import { Link, NavLink, Route, Routes } from 'react-router-dom'
import { useConnection } from '../services/useConnection'

const Battlefield = lazy(() => import('../engine/Battlefield').then((module) => ({ default: module.Battlefield })))
const LiveBattlefield = lazy(() => import('../engine/Battlefield').then((module) => ({ default: module.LiveBattlefield })))

const Profiles = lazy(() => import('../features/profiles/Profiles'))
const WalkPractice = lazy(() => import('../features/walks/WalkPractice'))
const Combat = lazy(() => import('../features/combat/Combat'))
const Debug = lazy(() => import('../features/debug/Debug'))
const Skirmish = lazy(() => import('../features/skirmish/Skirmish'))
const Maps = lazy(() => import('../features/maps/Maps'))

function Dashboard() {
  return <div className="dashboard">
    <div className="eyebrow">TACTICAL TABLETOP</div>
    <h1>Battlefield workshop</h1>
    <p className="intro">A combat-focused virtual tabletop. Explore the first grid prototype and verify the connection to the Rust server.</p>
    <Link className="primary-button" to="/battlefield">Open battlefield <span aria-hidden>↗</span></Link>
    <div className="milestone-panel">
      <span className="eyebrow">MAP EDITOR</span>
      <h2>Map library</h2>
      <p>Build a layered battlefield, recover a draft or explore Lantern Tavern.</p>
      <Link className="primary-button" to="/maps">Explore maps <span aria-hidden>↗</span></Link>
    </div>
  </div>
}

export function App() {
  const { health, socket } = useConnection()
  return <div className="app-shell">
    <aside className="sidebar">
      <Link to="/" className="brand">TACTICAL<span>TABLETOP</span></Link>
      <nav aria-label="Main navigation">
        <NavLink end to="/">Workshop</NavLink>
        <NavLink end to="/battlefield">Battlefield</NavLink>
        <NavLink to="/battlefield/live">Live room</NavLink>
        <NavLink to="/battlefield/walk">Walk practice</NavLink>
        <NavLink to="/battlefield/skirmish">Skirmish</NavLink>
        <NavLink to="/battlefield/combat">Combat</NavLink>
        <NavLink to="/battlefield/debug">Debug</NavLink>
        <NavLink to="/maps">Maps</NavLink>
        <NavLink to="/profiles">Profiles</NavLink>
      </nav>
      <div className="connection" aria-live="polite">
        <p><span className={health.data?.status === 'ok' && !health.isError ? 'dot good' : 'dot'} /> API: {health.isPending ? 'checking' : health.isError ? 'offline' : health.data?.status === 'ok' ? 'online' : 'degraded'}</p>
        <p><span className={socket === 'connected' ? 'dot good' : 'dot'} /> WebSocket: {socket}</p>
        <p>Database: {health.isError ? 'unknown' : health.data?.database?.replaceAll('_', ' ') ?? 'unknown'}</p>
      </div>
    </aside>
    <main className="main-content">
      <Routes>
        <Route path="/" element={<Dashboard />} />
        {['/maps', '/maps/new', '/maps/:id/edit', '/maps/test/:encounterId'].map(path =>
          <Route key={path} path={path} element={<Suspense fallback={<p>Loading maps…</p>}><Maps /></Suspense>} />)}
        <Route path="/profiles" element={<Suspense fallback={<p>Loading profiles…</p>}><Profiles /></Suspense>} />
        <Route path="/battlefield" element={<Suspense fallback={<p>Loading scene…</p>}><Battlefield /></Suspense>} />
        <Route path="/battlefield/live" element={<Suspense fallback={<p>Loading scene…</p>}><LiveBattlefield /></Suspense>} />
        <Route path="/battlefield/walk" element={<Suspense fallback={<p>Loading scene…</p>}><WalkPractice /></Suspense>} />
        <Route path="/battlefield/combat/:id?" element={<Suspense fallback={<p>Loading combat…</p>}><Combat /></Suspense>} />
        <Route path="/battlefield/debug" element={<Suspense fallback={<p>Loading debug…</p>}><Debug /></Suspense>} />
        <Route path="/battlefield/debug/:id" element={<Suspense fallback={<p>Loading combat…</p>}><Combat debug /></Suspense>} />
        <Route path="/battlefield/skirmish" element={<Suspense fallback={<p>Loading scene…</p>}><Skirmish /></Suspense>} />
        <Route path="*" element={<><h1>Page not found</h1><Link to="/">Return to workshop</Link></>} />
      </Routes>
    </main>
  </div>
}
