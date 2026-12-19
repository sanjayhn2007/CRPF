import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from './lib/supabase'
import './App.css'
import './polish.css'
import './theme.css'
import './responsive-polish.css'

type Role = 'USER' | 'ADMIN'
type Profile = {
  id: string; fno: string; email?: string | null; rank: string; full_name: string; platoon: string; role: Role; status: string
  base_el_used: number; base_cl_used: number; base_pre_june_days: number; balance_year: number; force_change_password: boolean; failed_login_attempts: number; deleted_at?: string | null
}
type PersonnelEntry = Pick<Profile, 'id' | 'fno' | 'rank' | 'full_name' | 'platoon'>
type Leave = {
  id: string; profile_id: string; fno: string; rank: string; full_name: string; platoon: string; leave_type: string
  start_date: string; end_date: string; days: number; el_days: number; cl_days: number; govt_ticket: boolean
  ticket_mode?: string | null; ticket_from?: string | null; ticket_to?: string | null; contact: string; reason: string
  status: string; remarks: string; created_at: string
}
type RequestRow = {
  id: string; profile_id: string | null; request_type: string; payload: Record<string, string | number | boolean>
  reason: string; status: string; admin_remarks: string; thread: { by: string; message: string; at: string }[]; created_at: string
  profile?: Pick<Profile, 'fno' | 'full_name' | 'rank'> | null
}
type LeavePolicy = {
  leave_year: number
  el_quota: number; cl_quota: number; early_cutoff: string; pre_june_target: number
  pre_june_seat_cap: number; post_june_seat_cap: number
  posted_strength: Record<string, number>; minimum_present: Record<string, number>
}
type Tab = 'overview' | 'apply' | 'status' | 'personnel' | 'my-requests' | 'sanction' | 'inbox' | 'users' | 'audit'

async function functionErrorMessage(error: unknown, fallback: string) {
  if (error && typeof error === 'object' && 'context' in error) {
    const context = (error as { context?: unknown }).context
    if (context instanceof Response) {
      try {
        const body = await context.clone().json() as { error?: string; message?: string }
        if (body.error || body.message) return body.error ?? body.message!
      } catch { /* Use the SDK message below when the response isn't JSON. */ }
    }
  }
  return error instanceof Error ? error.message : fallback
}

const ranks = ['INSP', 'SI', 'ASI', 'HC', 'CT']
const leaveTypes: Record<string, string> = {
  E_L: 'Earned Leave', C_L: 'Casual Leave', E_L_CL: 'E/L + C/L (first 5 days C/L)', R_H: 'Restricted Holiday',
  MEDICAL_LKD: 'Medical / LKD', PATERNITY_SPL: 'Paternity / Special',
}
const requestTypes: Record<string, string> = {
  PROFILE_CORRECTION: 'Profile correction', PASSWORD_RESET: 'Password reset', LEAVE_CHANGE: 'Leave cancellation / modification',
  BALANCE_CORRECTION: 'Leave balance correction', TICKET_CHANGE: 'Govt ticket change', GENERAL_QUERY: 'General query',
}
const months = Array.from({ length: 12 }, (_, index) => new Date(2000, index, 1).toLocaleString('en', { month: 'long' }))
const niceDate = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
const dateInputValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const leaveLabel = (value: string) => leaveTypes[value] ?? value.replaceAll('_', ' ')
const requestLabel = (value: string) => requestTypes[value] ?? value.replaceAll('_', ' ')
const monthIndex = (month: string) => Number(month.slice(5, 7)) - 1
const overlapsMonth = (item: Leave, month: number, year: number) => {
  const start = `${year}-${String(month + 1).padStart(2, '0')}-01`
  const end = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10)
  return item.start_date <= end && item.end_date >= start
}
const activeLeave = (item: Leave) => item.status === 'SANCTIONED'
const daysThrough = (start: string, end: string, cutoff: string, year: number) => {
  const first = Math.max(new Date(`${start}T00:00:00Z`).getTime(), Date.parse(`${year}-01-01T00:00:00Z`))
  const last = Math.min(new Date(`${end}T00:00:00Z`).getTime(), new Date(`${cutoff}T00:00:00Z`).getTime())
  return last < first ? 0 : Math.floor((last - first) / 86_400_000) + 1
}

function Icon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
    plus: 'M12 5v14M5 12h14', clock: 'M12 8v4l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
    inbox: 'M4 4h16v12h-4l-2 3h-4l-2-3H4zM4 12h4l2 3h4l2-3h4', users: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-3-3.87M14 3.13a4 4 0 0 1 0 7.75M10 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    shield: 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Zm-3-11 2 2 4-4',
    logout: 'M10 17l5-5-5-5m5 5H3m9-9h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7',
    search: 'm20 20-4.3-4.3M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z',
    download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4m4-5 5 5 5-5m-5 5V3',
    arrow: 'M7 17 17 7M7 7h10v10', bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0',
    file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8m-8 4h8',
  }
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="icon"><path d={paths[name] ?? paths.file} /></svg>
}

function CrpfLogo({ className = '' }: { className?: string }) {
  return <img className={`crpf-logo ${className}`} src="/crpf-emblem.jpg" alt="Central Reserve Police Force insignia" />
}

function ErrorText({ children }: { children: string }) {
  return children ? <div className="alert alert-error" role="alert">{children}</div> : null
}

function App() {
  const isAdminRoute = window.location.pathname.replace(/\/+$/, '') === '/admin/login'
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [needsGoogleProfile, setNeedsGoogleProfile] = useState(false)
  const [authNotice, setAuthNotice] = useState('')
  const [booting, setBooting] = useState(Boolean(supabase))
  const [tab, setTab] = useState<Tab>('overview')
  const [month, setMonth] = useState('all')
  const [leaves, setLeaves] = useState<Leave[]>([])
  const [requests, setRequests] = useState<RequestRow[]>([])
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [personnel, setPersonnel] = useState<PersonnelEntry[]>([])
  const [personnelLoading, setPersonnelLoading] = useState(false)
  const [personnelError, setPersonnelError] = useState('')
  const [policy, setPolicy] = useState<LeavePolicy | null>(null)
  const [audit, setAudit] = useState<Record<string, unknown>[]>([])
  const [toast, setToast] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('PENDING')
  const [passwordResetFor, setPasswordResetFor] = useState<{ fno: string; password: string } | null>(null)
  const [createDefaults, setCreateDefaults] = useState<UserForm>({ fno: '', rank: 'CT', full_name: '', platoon: '' })
  const lastAction = useRef(0)

  const announce = useCallback((message: string) => {
    setToast(message)
    window.setTimeout(() => setToast(''), 4000)
  }, [])

  const loadProfile = useCallback(async (nextSession: Session | null) => {
    if (!supabase || !nextSession) { setProfile(null); setNeedsGoogleProfile(false); return }
    const { data, error } = await supabase.from('profiles').select('*').eq('id', nextSession.user.id).maybeSingle()
    if (error) { setProfile(null); setNeedsGoogleProfile(false); return }
    if (!data) {
      setProfile(null)
      const isGoogle = nextSession.user.app_metadata?.provider === 'google' || (nextSession.user.app_metadata?.providers ?? []).includes('google')
      const intendedPortal = sessionStorage.getItem('crpf_google_portal')
      if (isAdminRoute || intendedPortal === 'admin') {
        setAuthNotice('This Google account is not provisioned as an administrator. Ask an administrator to provision it.')
        sessionStorage.removeItem('crpf_google_portal')
        setNeedsGoogleProfile(false)
        await supabase.auth.signOut()
      } else if (isGoogle && nextSession.user.email_confirmed_at) {
        setNeedsGoogleProfile(true)
      }
      return
    }
    setNeedsGoogleProfile(false)
    setAuthNotice('')
    const intendedPortal = sessionStorage.getItem('crpf_google_portal')
    sessionStorage.removeItem('crpf_google_portal')
    if (intendedPortal === 'admin' && data.role !== 'ADMIN') {
      setProfile(null)
      setAuthNotice('This Google account is not provisioned as an administrator. Ask an administrator to provision it.')
      await supabase.auth.signOut()
      return
    }
    setTab(data.role === 'ADMIN' ? 'overview' : 'apply')
    if (data.role === 'ADMIN' && !isAdminRoute) window.history.replaceState(null, '', '/admin/login')
    if (data.role !== 'ADMIN' && isAdminRoute) {
      setProfile(null)
      await supabase.auth.signOut()
      return
    }
    setProfile(data as Profile)
    if (data.status !== 'ACTIVE' && data.status !== 'LOCKED' && data.status !== 'PENDING') {
      await supabase.auth.signOut()
      setProfile(null)
    }
  }, [isAdminRoute])

  useEffect(() => {
    if (!supabase) return
    void supabase.auth.getSession().then(({ data }) => {
      lastAction.current = Date.now()
      setSession(data.session)
      void loadProfile(data.session)
      setBooting(false)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => {
      lastAction.current = Date.now()
      setSession(next)
      if (!next) { setProfile(null); setNeedsGoogleProfile(false); setTab('overview') }
      else window.setTimeout(() => void loadProfile(next), 0)
    })
    return () => listener.subscription.unsubscribe()
  }, [loadProfile])

  useEffect(() => {
    if (!session || !supabase) return
    const touch = () => { lastAction.current = Date.now() }
    const events: (keyof WindowEventMap)[] = ['click', 'keydown', 'pointerdown', 'touchstart']
    events.forEach((event) => window.addEventListener(event, touch, { passive: true }))
    const timer = window.setInterval(() => {
      if (Date.now() - lastAction.current > 15 * 60 * 1000) {
        void supabase.auth.signOut()
        announce('Signed out after 15 minutes of inactivity.')
      }
    }, 30_000)
    return () => { events.forEach((event) => window.removeEventListener(event, touch)); window.clearInterval(timer) }
  }, [session, announce])

  useEffect(() => {
    if (!session || !supabase) return
    let checking = false
    const timer = window.setInterval(async () => {
      if (checking) return
      checking = true
      const { data } = await supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle()
      checking = false
      if (!data || data.status === 'INACTIVE' || data.deleted_at) {
        await supabase.auth.signOut()
        return
      }
      setProfile(data as Profile)
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [session])

  const refreshData = useCallback(async () => {
    if (!supabase || !session || !profile) return
    setLoading(true)
    setLoadError('')
    const policyRes = await supabase.from('leave_policy').select('*').eq('id', true).single()
    if (!policyRes.error && policyRes.data) setPolicy(policyRes.data as LeavePolicy)
    const activeYear = policyRes.data?.leave_year
    const [leaveRes, requestRes, profilesRes, auditRes] = await Promise.all([
      activeYear
        ? supabase.from('leave_applications').select('*').gte('start_date', `${activeYear}-01-01`).lte('start_date', `${activeYear}-12-31`).order('created_at', { ascending: false }).limit(500)
        : Promise.resolve({ data: null, error: policyRes.error ?? new Error('Leave policy is not configured') }),
      profile.role === 'ADMIN' ? supabase.from('requests').select('*,profile:profiles(fno,full_name,rank)').order('created_at', { ascending: false }).limit(500) : Promise.resolve({ data: [], error: null }),
      profile.role === 'ADMIN' ? supabase.from('profiles').select('*').order('rank').order('fno').limit(250) : Promise.resolve({ data: [], error: null }),
      profile.role === 'ADMIN' ? supabase.from('audit_log').select('*').order('at', { ascending: false }).limit(200) : Promise.resolve({ data: [], error: null }),
    ])
    if (!leaveRes.error) setLeaves((leaveRes.data ?? []) as Leave[])
    if (!requestRes.error) setRequests((requestRes.data ?? []) as RequestRow[])
    if (!profilesRes.error) setProfiles((profilesRes.data ?? []) as Profile[])
    if (!auditRes.error) setAudit((auditRes.data ?? []) as Record<string, unknown>[])
    const failedSections = [
      [leaveRes.error, 'leave applications'],
      [requestRes.error, 'support requests'],
      [profilesRes.error, 'personnel records'],
      [auditRes.error, 'audit history'],
    ].filter(([error]) => Boolean(error)).map(([, section]) => String(section))
    if (policyRes.error || !policyRes.data) {
      setLoadError('Coy policy could not be loaded. Retry, or sign out and sign in again. If the problem continues, ask an administrator to check database access.')
    } else if (failedSections.length > 0) {
      const sections = failedSections.length === 1
        ? failedSections[0]
        : `${failedSections.slice(0, -1).join(', ')} and ${failedSections.at(-1)}`
      setLoadError(`Could not load ${sections}. Retry to fetch the latest records.`)
    }
    setLoading(false)
  }, [session, profile])

  useEffect(() => {
    const timer = window.setTimeout(() => { void refreshData() }, 0)
    return () => window.clearTimeout(timer)
  }, [refreshData])

  useEffect(() => {
    if (!session || profile?.role !== 'ADMIN') return
    const timer = window.setInterval(() => { void refreshData() }, 30_000)
    return () => window.clearInterval(timer)
  }, [session, profile?.role, refreshData])

  const onSignedIn = async (next: Session) => {
    setSession(next)
    lastAction.current = Date.now()
    await loadProfile(next)
  }

  const loadPersonnel = useCallback(async () => {
    if (!supabase || !session || profile?.status !== 'ACTIVE') return
    setPersonnelLoading(true)
    setPersonnelError('')
    const { data, error } = await supabase.functions.invoke('coy-portal', { body: { op: 'personnel_directory' } })
    if (error || data?.error || !Array.isArray(data?.personnel)) {
      setPersonnelError(data?.error ?? await functionErrorMessage(error, 'Could not load the personnel directory.'))
    } else {
      setPersonnel(data.personnel as PersonnelEntry[])
    }
    setPersonnelLoading(false)
  }, [session, profile])

  const onGoogleProfileComplete = async (nextProfile: Profile) => {
    setProfile(nextProfile)
    setNeedsGoogleProfile(false)
  }

  if (booting) return <div className="full-loader"><span className="loader" /> Loading your secure portal…</div>
  if (!isSupabaseConfigured || !supabase) return <SetupScreen />
  if (session && needsGoogleProfile && !isAdminRoute) return <GoogleProfileCompletion session={session} onComplete={onGoogleProfileComplete} />
  if (!session || !profile) return <LoginScreen portal={isAdminRoute ? 'admin' : 'user'} onSignedIn={onSignedIn} authNotice={authNotice} />
  if (profile.status === 'LOCKED') return <LockedScreen fno={profile.fno} onLogout={() => void supabase.auth.signOut()} />
  if (profile.status === 'PENDING') return <AwaitingApprovalScreen fno={profile.fno} onLogout={() => void supabase.auth.signOut()} />
  if (!policy) return <PolicyLoadError busy={loading} onRetry={() => void refreshData()} onLogout={() => void supabase.auth.signOut()} />

  const isAdmin = profile.role === 'ADMIN'
  const openRequests = requests.filter((item) => item.status === 'OPEN').length
  const navItems: { id: Tab; label: string; mobileLabel: string; icon: string; badge?: number }[] = isAdmin
    ? [
        { id: 'overview', label: 'Overview', mobileLabel: 'Home', icon: 'grid' }, { id: 'sanction', label: 'Leave approvals', mobileLabel: 'Approvals', icon: 'clock' },
        { id: 'inbox', label: 'Requests', mobileLabel: 'Requests', icon: 'inbox', badge: openRequests }, { id: 'users', label: 'Personnel', mobileLabel: 'People', icon: 'users' },
        { id: 'audit', label: 'Audit log', mobileLabel: 'Audit', icon: 'shield' },
      ]
    : [
        { id: 'apply', label: 'Leave application', mobileLabel: 'Apply', icon: 'plus' },
        { id: 'status', label: 'My applications', mobileLabel: 'My leave', icon: 'file' },
        { id: 'personnel', label: 'Personnel directory', mobileLabel: 'People', icon: 'users' },
      ]

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a href="#home" className="brand" onClick={(event) => { event.preventDefault(); setTab(isAdmin ? 'overview' : 'apply') }}>
          <CrpfLogo /><div><strong>CRPF · COY LEAVE</strong><span>PERSONNEL SERVICES</span></div>
        </a>
        <div className="unit-label"><span className="online-dot" /> SECURE PERSONNEL ACCESS</div>
        <nav className="main-nav" aria-label="Main navigation">
          {navItems.map((item) => <button key={item.id} aria-label={item.label} className={`nav-item ${tab === item.id ? 'active' : ''}`} onClick={() => { setTab(item.id); if (item.id === 'personnel') void loadPersonnel() }}>
            <Icon name={item.icon} /><span className="nav-label">{item.label}</span><span className="nav-mobile-label" aria-hidden="true">{item.mobileLabel}</span>{item.badge ? <b className="nav-badge">{item.badge}</b> : null}
          </button>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="profile-mini"><div className="avatar">{profile.full_name.slice(0, 1).toUpperCase()}</div><div><b>{profile.full_name}</b><span>{profile.rank} · F/No {profile.fno}</span></div></div>
          <button className="nav-item logout" onClick={() => void supabase.auth.signOut()}><Icon name="logout" /><span>Sign out</span></button>
          <div className="sidebar-foot">{policy.leave_year} COMPANY LEAVE OPERATIONS<br />Access is recorded for audit.</div>
        </div>
      </aside>
      <main className="main-content">
        <header className="topbar">
          <div><div className="eyebrow">{isAdmin ? 'COMMAND · ADMINISTRATOR' : 'CRPF PERSONNEL · SELF SERVICE'}</div><h1>{navItems.find((item) => item.id === tab)?.label ?? 'Coy leave portal'}</h1></div>
          <div className="topbar-actions">{isAdmin && <><button className="button secondary admin-refresh" aria-label="Refresh portal data" title="Refresh portal data" onClick={() => void refreshData()} disabled={loading}><span className="refresh-full">{loading ? 'Refreshing…' : 'Refresh'}</span><span className="refresh-compact" aria-hidden="true">↻</span></button><label className="month-select"><span>VIEW PERIOD</span><select value={month} onChange={(event) => setMonth(event.target.value)}><option value="all">Full year</option>{months.map((label, index) => <option key={label} value={`${policy.leave_year}-${String(index + 1).padStart(2, '0')}`}>{label} {policy.leave_year}</option>)}</select></label></>}
            <div className="top-user"><span className="online-dot" /><span>{profile.role === 'ADMIN' ? 'COMMAND ADMIN' : 'ACTIVE PERSONNEL'}</span></div></div>
        </header>
        {loadError && isAdmin && <div className="page-pad portal-alert-wrap"><div className="portal-load-alert" role="alert"><span className="portal-load-alert-icon"><Icon name="file" /></span><div className="portal-load-alert-copy"><strong>Some information is unavailable</strong><span>{loadError}</span></div><button className="button secondary compact-button" onClick={() => void refreshData()} disabled={loading}>{loading ? 'Retrying…' : 'Retry'}</button></div></div>}
        <div className="page-pad">
          {tab === 'overview' && isAdmin && <Overview profile={profile} profiles={profiles} leaves={leaves} month={month} policy={policy} onExport={() => exportCsv(leaves, `crpf-applications-${policy.leave_year}.csv`)} />}
          {tab === 'apply' && !isAdmin && <ApplyLeave profile={profile} leaves={leaves} policy={policy} notify={announce} onSubmitted={refreshData} />}
          {tab === 'status' && !isAdmin && <MyStatus profile={profile} leaves={leaves} policy={policy} onChanged={refreshData} />}
          {tab === 'personnel' && !isAdmin && <PersonnelDirectory rows={personnel} loading={personnelLoading} error={personnelError} onRetry={() => void loadPersonnel()} />}
          {tab === 'my-requests' && !isAdmin && <RequestsPage profile={profile} requests={requests.filter((item) => item.profile_id === profile.id)} leaves={leaves.filter((item) => item.profile_id === profile.id)} policy={policy} notify={announce} onChanged={refreshData} />}
          {tab === 'sanction' && isAdmin && <SanctionDesk leaves={leaves} profiles={profiles} month={month} policy={policy} statusFilter={statusFilter} setStatusFilter={setStatusFilter} notify={announce} onChanged={refreshData} />}
          {tab === 'inbox' && isAdmin && <RequestsInbox requests={requests.filter((item) => ['OPEN', 'REPLIED'].includes(item.status))} notify={announce} onChanged={refreshData} onTempPassword={setPasswordResetFor} />}
          {tab === 'users' && isAdmin && <UserManagement profiles={profiles} policy={policy} search={search} setSearch={setSearch} defaults={createDefaults} setDefaults={setCreateDefaults} notify={announce} onChanged={refreshData} onTempPassword={setPasswordResetFor} />}
          {tab === 'audit' && isAdmin && <AuditLog rows={audit} />}
          {loading && <div className="loading-line"><span className="loader small" /> Syncing latest records</div>}
        </div>
      </main>
      {toast && <div className="toast" role="status">{toast}</div>}
      {passwordResetFor && <div className="modal-backdrop" role="presentation"><div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="temp-password-title">
        <div className="modal-icon"><Icon name="shield" /></div><h2 id="temp-password-title">Temporary password issued</h2>
        <p>Provide this once to <strong>{passwordResetFor.fno}</strong>. They must choose a new password at next sign in.</p>
        <div className="secret-value">{passwordResetFor.password}</div><button className="button primary full" onClick={() => { void navigator.clipboard?.writeText(passwordResetFor.password); announce('Temporary password copied.'); setPasswordResetFor(null) }}>Copy and close</button>
        <button className="text-button full" onClick={() => setPasswordResetFor(null)}>Close</button>
      </div></div>}
    </div>
  )
}

function PolicyLoadError({ busy, onRetry, onLogout }: { busy: boolean; onRetry: () => void; onLogout: () => void }) {
  return <div className="auth-screen"><div className="auth-card centered"><div className="lock-mark"><Icon name="file" /></div><div className="eyebrow">PORTAL DATA UNAVAILABLE</div><h1>Could not load Coy policy</h1><p>The portal is signed in, but the leave policy could not be read. Retry the database request, or sign out and try again.</p><button className="button primary full" disabled={busy} onClick={onRetry}>{busy ? 'Retrying…' : 'Retry'}</button><button className="text-button full" onClick={onLogout}>Sign out</button></div></div>
}

function SetupScreen() {
  return <div className="auth-screen"><div className="auth-card"><CrpfLogo className="large" /><div className="eyebrow">CRPF COY LEAVE</div><h1>Portal setup required</h1><p>Set the Supabase project URL and publishable key in <code>.env.local</code>, then restart Vite.</p><pre>VITE_SUPABASE_URL=https://your-project.supabase.co<br />VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_…</pre></div></div>
}

function LoginScreen({ portal, onSignedIn, authNotice = '' }: { portal: 'user' | 'admin'; onSignedIn: (session: Session) => Promise<void>; authNotice?: string }) {
  const [fno, setFno] = useState(''); const [password, setPassword] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<'signup' | 'login'>(portal === 'admin' || window.location.search.includes('mode=login') ? 'login' : 'signup')
  const [signup, setSignup] = useState({ full_name: '', fno: '', rank: 'CT', platoon: '', email: '', password: '' })
  const [notice, setNotice] = useState('')
  const signInWithGoogle = async () => {
    setBusy(true); setError(''); setNotice('')
    sessionStorage.setItem('crpf_google_portal', portal)
    const { error: oauthError } = await supabase!.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${window.location.origin}/` } })
    if (oauthError) { sessionStorage.removeItem('crpf_google_portal'); setError(oauthError.message); setBusy(false) }
  }
  const signIn = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    const { data, error: invokeError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'login', fno, password, audience: portal } })
    if (invokeError || data?.error || !data?.session) { setError(data?.error ?? await functionErrorMessage(invokeError, 'Unable to sign in.')); setBusy(false); return }
    const { data: sessionData, error: sessionError } = await supabase!.auth.setSession(data.session)
    if (sessionError || !sessionData.session) { setError(sessionError?.message ?? 'Could not establish a session.'); setBusy(false); return }
    await onSignedIn(sessionData.session); setBusy(false)
  }
  const submitSignup = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setNotice('')
    const fnoValue = signup.fno.trim().toUpperCase()
    if (!/^[A-Z0-9/-]{1,24}$/.test(fnoValue)) { setError('Enter a valid Force Number.'); setBusy(false); return }
    const { data, error: signupError } = await supabase!.auth.signUp({
      email: signup.email.trim().toLowerCase(), password: signup.password,
      options: {
        emailRedirectTo: `${window.location.origin}/`,
        data: { signup_flow: 'self_service', fno: fnoValue, rank: signup.rank, full_name: signup.full_name.trim(), platoon: signup.platoon.trim() },
      },
    })
    if (signupError) setError(signupError.message)
    else if (data.session) await onSignedIn(data.session)
    else {
      setMode('login')
      setNotice('Account created. Check your email to confirm your address, then sign in here.')
    }
    setBusy(false)
  }
  return <div className="auth-screen">
    <div className="auth-aside"><div className="auth-aside-inner"><CrpfLogo className="inverse" /><div className="eyebrow">CENTRAL RESERVE POLICE FORCE</div><h1>Leave services,<br /><em>with clarity and care.</em></h1><p>A secure digital service for personnel to submit leave applications and for command staff to review them.</p>
      <div className="auth-rule"><span>PERSONNEL</span><span>COMMAND</span><span>CRPF</span><small>SELF SERVICE</small><small>REVIEW</small><small>LEAVE PORTAL</small></div><div className="auth-deco">CRPF</div></div></div>
    <div className="auth-main"><div className="auth-card">
      <div className="brand-mobile"><CrpfLogo /><strong>CRPF · COY LEAVE</strong></div>
      {authNotice && <div className="alert alert-error" role="alert">{authNotice}</div>}{notice && <div className="alert alert-success" role="status">{notice}</div>}
      {portal === 'user' && mode === 'signup' ? <><div className="eyebrow">PERSONNEL REGISTRATION</div><h2>Create your account</h2><p className="auth-copy">Sign up with your details, confirm your email, then sign in.</p><form className="form-stack" onSubmit={submitSignup}>
        <label>Full name<input required maxLength={120} value={signup.full_name} onChange={(e) => setSignup({ ...signup, full_name: e.target.value })} /></label>
        <div className="form-row"><label>Force Number<input required maxLength={24} value={signup.fno} onChange={(e) => setSignup({ ...signup, fno: e.target.value.toUpperCase() })} /></label><label>Rank<select value={signup.rank} onChange={(e) => setSignup({ ...signup, rank: e.target.value })}>{ranks.map((rank) => <option key={rank}>{rank}</option>)}</select></label></div>
        <label>Platoon<input maxLength={40} value={signup.platoon} onChange={(e) => setSignup({ ...signup, platoon: e.target.value })} /></label><label>Email address<input required type="email" autoComplete="email" value={signup.email} onChange={(e) => setSignup({ ...signup, email: e.target.value })} /></label>
        <label>Password<input required minLength={12} type="password" autoComplete="new-password" value={signup.password} onChange={(e) => setSignup({ ...signup, password: e.target.value })} /><small>At least 12 characters.</small></label><ErrorText>{error}</ErrorText><button className="button primary full" disabled={busy}>{busy ? 'Creating account…' : 'Sign up'}<Icon name="arrow" /></button><div className="auth-divider">or</div><button type="button" className="button secondary full" disabled={busy} onClick={() => void signInWithGoogle()}>Continue with Google</button></form>
        <div className="auth-links"><button className="text-button" onClick={() => { setMode('login'); setError(''); setNotice('') }}>Already have an account? Sign in</button><a className="text-button" href="/admin/login">Administrator sign in</a></div>
      </> : <><div className="eyebrow">{portal === 'admin' ? 'ADMINISTRATOR ACCESS' : 'SECURE ACCESS'}</div><h2>{portal === 'admin' ? 'Admin sign in' : 'Welcome back'}</h2><p className="auth-copy">Sign in with your Force Number and password.</p>{portal === 'admin' && <p className="admin-access-note">Only accounts marked <b>ADMIN</b> and <b>ACTIVE</b> in Supabase can sign in here.</p>}<form onSubmit={signIn} className="form-stack">
        <label>Force Number<div className="input-icon"><span>F/No</span><input required autoFocus autoComplete="username" value={fno} onChange={(e) => setFno(e.target.value.toUpperCase())} placeholder="Enter your F/No" /></div></label>
        <label>Password<input required type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" /></label>
        <ErrorText>{error}</ErrorText><button className="button primary full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<Icon name="arrow" /></button><div className="auth-divider">or</div><button type="button" className="button secondary full" disabled={busy} onClick={() => void signInWithGoogle()}>Continue with Google</button></form>
        {portal === 'user' && <div className="auth-links"><button className="text-button" onClick={() => { setMode('signup'); setError(''); setNotice('') }}>Create a user account</button><a className="text-button" href="/admin/login">Administrator sign in</a></div>}
      </>}
      <div className="auth-privacy"><Icon name="shield" /> Your access and administrative actions are logged securely.</div>
    </div></div>
  </div>
}

function GoogleProfileCompletion({ session, onComplete }: { session: Session; onComplete: (profile: Profile) => void }) {
  const [form, setForm] = useState({ full_name: String(session.user.user_metadata?.full_name ?? session.user.user_metadata?.name ?? ''), fno: '', rank: 'CT', platoon: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    const { data, error: invokeError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'complete_google_profile', profile: { ...form, fno: form.fno.trim().toUpperCase(), full_name: form.full_name.trim(), platoon: form.platoon.trim() } } })
    if (invokeError || data?.error || !data?.profile) { setError(data?.error ?? await functionErrorMessage(invokeError, 'Could not finish your profile.')); setBusy(false); return }
    onComplete(data.profile as Profile); setBusy(false)
  }
  return <div className="auth-screen"><div className="auth-card centered"><CrpfLogo className="large" /><div className="eyebrow">PERSONNEL REGISTRATION</div><h1>Complete your profile</h1><p className="auth-copy">Signed in as {session.user.email}. Add your service details to continue.</p><form className="form-stack" onSubmit={submit}>
    <label>Full name<input required maxLength={120} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></label>
    <div className="form-row"><label>Force Number<input required maxLength={24} value={form.fno} onChange={(e) => setForm({ ...form, fno: e.target.value.toUpperCase() })} /></label><label>Rank<select value={form.rank} onChange={(e) => setForm({ ...form, rank: e.target.value })}>{ranks.map((rank) => <option key={rank}>{rank}</option>)}</select></label></div>
    <label>Platoon<input maxLength={40} value={form.platoon} onChange={(e) => setForm({ ...form, platoon: e.target.value })} /></label><ErrorText>{error}</ErrorText><button className="button primary full" disabled={busy}>{busy ? 'Saving profile…' : 'Continue'}</button>
  </form><button className="text-button full" onClick={() => void supabase!.auth.signOut()}>Sign out</button></div></div>
}

function LockedScreen({ fno, onLogout }: { fno: string; onLogout: () => void }) {
  return <div className="auth-screen"><div className="auth-card centered"><div className="lock-mark"><Icon name="shield" /></div><div className="eyebrow">ACCESS PAUSED</div><h1>Account locked</h1><p>Five failed sign-in attempts locked F/No <strong>{fno}</strong>. Ask an administrator to unlock the account.</p><button className="button secondary full" onClick={onLogout}>Return to sign in</button></div></div>
}

function AwaitingApprovalScreen({ fno, onLogout }: { fno: string; onLogout: () => void }) {
  return <div className="auth-screen"><div className="auth-card centered"><div className="lock-mark"><Icon name="users" /></div><div className="eyebrow">EMAIL CONFIRMED</div><h1>Awaiting approval</h1><p>Your email is confirmed for F/No <strong>{fno}</strong>. The Coy admin must approve your account before portal access is enabled.</p><button className="button secondary full" onClick={onLogout}>Return to sign in</button></div></div>
}

function SectionTitle({ eyebrow, title, description, right }: { eyebrow?: string; title: string; description?: string; right?: ReactNode }) {
  return <div className="section-title"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h2>{title}</h2>{description && <p>{description}</p>}</div>{right && <div className="section-actions">{right}</div>}</div>
}

function MetricCard({ label, value, note, accent, icon }: { label: string; value: string | number; note: string; accent?: string; icon: string }) {
  return <div className={`metric-card ${accent ?? ''}`}><div className="metric-top"><span>{label}</span><div className="metric-icon"><Icon name={icon} /></div></div><strong>{value}</strong><small>{note}</small></div>
}

function Overview({ profile, profiles, leaves, month, policy, onExport }: { profile: Profile; profiles: Profile[]; leaves: Leave[]; month: string; policy: LeavePolicy; onExport: () => void }) {
  const active = profiles.filter((item) => item.status === 'ACTIVE' && !item.deleted_at)
  const pending = leaves.filter((item) => item.status === 'PENDING' && (month === 'all' || overlapsMonth(item, monthIndex(month), policy.leave_year))).length
  const sanctioned = leaves.filter((item) => activeLeave(item) && (month === 'all' || overlapsMonth(item, monthIndex(month), policy.leave_year)))
  const peopleAway = new Set(sanctioned.map((item) => item.profile_id)).size
  const selectedMonth = month === 'all' ? 0 : monthIndex(month)
  const totalAtEnd = new Set(active.filter((person) => {
    const used = (person.balance_year === policy.leave_year ? person.base_el_used + person.base_cl_used : 0) + leaves.filter((item) => item.profile_id === person.id && item.status === 'SANCTIONED').reduce((sum, item) => sum + item.el_days + item.cl_days, 0)
    return used >= policy.el_quota + policy.cl_quota
  }).map((person) => person.id)).size
  const targetMet = new Set(active.filter((person) => {
    const used = (person.balance_year === policy.leave_year ? person.base_pre_june_days : 0) + leaves.filter((item) => item.profile_id === person.id && item.status === 'SANCTIONED').reduce((sum, item) => sum + daysThrough(item.start_date, item.end_date, policy.early_cutoff, policy.leave_year) * ((item.el_days + item.cl_days) / item.days), 0)
    return used >= policy.pre_june_target
  }).map((person) => person.id)).size
  const rankList = Object.keys(policy.posted_strength)
  const matrix = rankList.map((rank) => {
    const people = active.filter((person) => person.rank === rank)
    const away = new Set(sanctioned.filter((item) => item.rank === rank).map((item) => item.profile_id)).size
    return { rank, total: people.length, away, present: people.length - away, minimum: policy.minimum_present[rank] }
  })
  const yearRows = months.map((name, index) => {
    const rows = leaves.filter((item) => item.status === 'SANCTIONED' && overlapsMonth(item, index, policy.leave_year))
    const away = new Set(rows.map((item) => item.profile_id)).size
    const cutoffMonth = Number(policy.early_cutoff.slice(5, 7)) - 1
    const cap = index < cutoffMonth ? policy.pre_june_seat_cap : index === cutoffMonth ? `${policy.pre_june_seat_cap} / ${policy.post_june_seat_cap}` : policy.post_june_seat_cap
    return { name, away, present: active.length - away, cap }
  })
  const maxAway = Math.max(1, ...yearRows.map((row) => row.away))
  const yearEndRisks = Math.max(0, active.length - totalAtEnd)
  const displayPeriod = month === 'all' ? `Full year ${policy.leave_year}` : `${months[selectedMonth]} ${policy.leave_year}`
  return <div className="dashboard-view">
    <SectionTitle eyebrow={`COMMAND OVERVIEW · ${displayPeriod.toUpperCase()}`} title={`Good day, ${profile.full_name.split(' ')[0]}`} description="Here’s the current Coy leave picture and the decisions waiting with the command team." right={<button className="button secondary" onClick={onExport}><Icon name="download" /> Export applications</button>} />
    <div className="metrics-grid"><MetricCard label="Active strength" value={`${active.length} / ${Object.values(policy.posted_strength).reduce((sum, value) => sum + value, 0)}`} note="posted personnel accounts" icon="users" /><MetricCard label="Currently on leave" value={peopleAway} note={`${month === 'all' ? 'unique personnel · year view' : 'unique personnel · selected month'}`} icon="clock" accent="amber" /><MetricCard label="Awaiting decision" value={pending} note="pending applications" icon="inbox" accent="olive" /><MetricCard label="Year-end quota met" value={`${totalAtEnd} / ${active.length}`} note={`personnel with ${policy.el_quota + policy.cl_quota} days recorded`} icon="shield" /></div>
    <div className="dashboard-grid">
      <section className="panel matrix-panel"><div className="panel-heading"><div><div className="eyebrow">STRENGTH CHECK</div><h3>Rank-wise present strength</h3><p>Sanction guards compare against minimum present.</p></div><span className="pill neutral">MINIMUMS</span></div>
        <div className="table-scroll"><table><thead><tr><th>Rank</th><th>Posted</th><th>On leave</th><th>Present</th><th>Minimum</th><th>Check</th></tr></thead><tbody>{matrix.map((row) => <tr key={row.rank}><td><b>{row.rank}</b></td><td>{row.total}</td><td>{row.away}</td><td className="strong-cell">{row.present}</td><td>{row.minimum}</td><td><span className={`status-pill ${row.present >= row.minimum ? 'good' : 'bad'}`}>{row.present >= row.minimum ? 'Within limit' : 'Below min'}</span></td></tr>)}</tbody></table></div>
        <div className="strength-summary"><div className="strength-meta"><span>COY STRENGTH</span><b>{active.length} active</b></div><div className="strength-bar"><span style={{ width: `${Math.min(100, active.length / Object.values(policy.posted_strength).reduce((sum, value) => sum + value, 0) * 100)}%` }} /></div><small>Rank distribution updates from active user accounts.</small></div>
      </section>
      <section className="panel year-panel"><div className="panel-heading"><div><div className="eyebrow">QUOTA MILESTONES</div><h3>Year-end readiness</h3><p>Based on sanctioned balance-consuming leave.</p></div><span className="calendar-icon">27</span></div>
        <div className="milestone"><div className="milestone-copy"><div><b>Early-year target · {niceDate(policy.early_cutoff)}</b><small>{policy.pre_june_target} days recorded</small></div><strong>{targetMet}/{active.length}</strong></div><div className="progress-track"><span style={{ width: `${active.length ? targetMet / active.length * 100 : 0}%` }} /></div></div>
        <div className="milestone"><div className="milestone-copy"><div><b>Year-end · 31 December</b><small>{policy.el_quota + policy.cl_quota} days recorded</small></div><strong>{totalAtEnd}/{active.length}</strong></div><div className="progress-track gold"><span style={{ width: `${active.length ? totalAtEnd / active.length * 100 : 0}%` }} /></div></div>
        <div className="milestone-foot"><span className="risk-dot" /> Figures update from approved applications and balance corrections.</div>
      </section>
    </div>
    <div className={`risk-callout ${yearEndRisks > 0 ? 'watch' : ''}`}><div className="risk-callout-icon"><Icon name="bell" /></div><div><b>Year-end risk watch</b><span>{yearEndRisks > 0 ? `${yearEndRisks} active personnel have not yet reached their full recorded leave quota. Review pending requests and planned leave windows.` : 'All active personnel have their full leave quota recorded.'}</span></div><strong>{yearEndRisks} <small>TO REVIEW</small></strong></div>
    <section className="panel month-panel"><div className="panel-heading"><div><div className="eyebrow">LEAVE SEAT OUTLOOK</div><h3>12-month Coy matrix</h3><p>One person counts once per month, regardless of application count.</p></div><div className="legend"><span><i className="legend-dot olive" />Present</span><span><i className="legend-dot amber" />On leave</span></div></div>
      <div className="month-grid">{yearRows.map((row) => <div className={`month-cell ${selectedMonth === months.indexOf(row.name) && month !== 'all' ? 'selected' : ''}`} key={row.name}><div className="month-cell-head"><span>{row.name.slice(0, 3)}</span><b>{row.away}</b></div><div className="month-track"><span style={{ width: `${Math.max(5, row.away / maxAway * 100)}%` }} /></div><div className="month-cell-foot"><span>{row.present} present</span><span>cap {row.cap}</span></div></div>)}</div>
    </section>
  </div>
}

function balanceFor(profile: Profile, leaves: Leave[], policy: LeavePolicy) {
  const approved = leaves.filter((item) => item.profile_id === profile.id && item.status === 'SANCTIONED')
  const baseEl = profile.balance_year === policy.leave_year ? profile.base_el_used : 0
  const baseCl = profile.balance_year === policy.leave_year ? profile.base_cl_used : 0
  const elUsed = baseEl + approved.reduce((sum, item) => sum + item.el_days, 0)
  const clUsed = baseCl + approved.reduce((sum, item) => sum + item.cl_days, 0)
  return { elUsed, clUsed, elLeft: Math.max(0, policy.el_quota - elUsed), clLeft: Math.max(0, policy.cl_quota - clUsed), total: elUsed + clUsed }
}

function BalanceCards({ profile, leaves, policy }: { profile: Profile; leaves: Leave[]; policy: LeavePolicy }) {
  const balance = balanceFor(profile, leaves, policy)
  return <div className="balance-grid"><div className="balance-card"><div className="balance-card-top"><span>Earned Leave</span><span className="balance-symbol">E/L</span></div><div className="balance-number">{balance.elLeft}<small>days remaining</small></div><div className="balance-track"><span style={{ width: `${Math.min(100, balance.elUsed / policy.el_quota * 100)}%` }} /></div><div className="balance-foot"><span>{balance.elUsed} used</span><span>of {policy.el_quota} days</span></div></div><div className="balance-card cl"><div className="balance-card-top"><span>Casual Leave</span><span className="balance-symbol">C/L</span></div><div className="balance-number">{balance.clLeft}<small>days remaining</small></div><div className="balance-track"><span style={{ width: `${Math.min(100, balance.clUsed / policy.cl_quota * 100)}%` }} /></div><div className="balance-foot"><span>{balance.clUsed} used</span><span>of {policy.cl_quota} days</span></div></div><div className="balance-card combined"><div className="balance-card-top"><span>Annual quota</span><span className="balance-symbol">{policy.leave_year}</span></div><div className="balance-number">{Math.max(0, policy.el_quota + policy.cl_quota - balance.total)}<small>days remaining</small></div><div className="balance-track"><span style={{ width: `${Math.min(100, balance.total / (policy.el_quota + policy.cl_quota) * 100)}%` }} /></div><div className="balance-foot"><span>{balance.total} used</span><span>of {policy.el_quota + policy.cl_quota} days</span></div></div></div>
}

function ApplyLeave({ profile, leaves, policy, notify, onSubmitted }: { profile: Profile; leaves: Leave[]; policy: LeavePolicy; notify: (message: string) => void; onSubmitted: () => Promise<void> }) {
  const [form, setForm] = useState({ leave_type: 'E_L', start_date: '', end_date: '', govt_ticket: false, ticket_mode: 'RAIL', ticket_from: '', ticket_to: '', contact: '', reason: '' })
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [suggestions, setSuggestions] = useState<{ start: string; end: string }[]>([])
  const spanDays = form.start_date && form.end_date ? Math.max(0, Math.round((new Date(`${form.end_date}T00:00:00`).getTime() - new Date(`${form.start_date}T00:00:00`).getTime()) / 86_400_000) + 1) : 0
  const balance = balanceFor(profile, leaves, policy)
  const pendingUsage = leaves.filter((item) => item.profile_id === profile.id && item.status === 'PENDING').reduce((used, item) => ({ el: used.el + item.el_days, cl: used.cl + item.cl_days }), { el: 0, cl: 0 })
  const makeSuggestions = () => {
    const duration = Math.min(7, Math.max(1, spanDays || 5)); const found: { start: string; end: string }[] = []
    const cursor = new Date(`${policy.leave_year}-01-01T00:00:00`)
    const today = new Date(); const earliest = today.getFullYear() === policy.leave_year ? new Date(Math.max(cursor.getTime(), today.getTime())) : cursor
    for (let offset = 0; offset < 330 && found.length < 3; offset += 1) {
      const start = new Date(earliest); start.setDate(start.getDate() + offset)
      if (start.getFullYear() !== policy.leave_year) break
      const end = new Date(start); end.setDate(end.getDate() + duration - 1)
      if (end.getFullYear() !== policy.leave_year) continue
      const s = dateInputValue(start); const e = dateInputValue(end)
      const free = leaves.every((item) => item.profile_id !== profile.id || ['REJECTED', 'CANCELLED'].includes(item.status) || item.end_date < s || item.start_date > e)
      if (free) found.push({ start: s, end: e })
    }
    setSuggestions(found)
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError('')
    if (!form.start_date || !form.end_date || spanDays < 1) { setError('Choose a valid date range.'); return }
    if (!form.start_date.startsWith(`${policy.leave_year}-`) || !form.end_date.startsWith(`${policy.leave_year}-`)) { setError(`Leave dates must be within ${policy.leave_year}.`); return }
    if (spanDays > policy.el_quota + policy.cl_quota) { setError(`A leave request can be at most ${policy.el_quota + policy.cl_quota} days.`); return }
    if (form.govt_ticket && (!form.ticket_from.trim() || !form.ticket_to.trim())) { setError('Enter the origin and destination for the Govt ticket.'); return }
    const elDays = form.leave_type === 'E_L' ? spanDays : form.leave_type === 'E_L_CL' ? Math.max(0, spanDays - 5) : 0
    const clDays = form.leave_type === 'C_L' ? spanDays : form.leave_type === 'E_L_CL' ? Math.min(5, spanDays) : 0
    if (elDays > Math.max(0, balance.elLeft - pendingUsage.el) || clDays > Math.max(0, balance.clLeft - pendingUsage.cl)) { setError('This request exceeds your remaining balance after pending applications.'); return }
    if (leaves.some((item) => item.profile_id === profile.id && !['REJECTED', 'CANCELLED'].includes(item.status) && item.start_date <= form.end_date && item.end_date >= form.start_date)) { setError('You already have a pending or sanctioned application overlapping these dates.'); return }
    setBusy(true)
    const { error: submitError } = await supabase!.rpc('submit_leave', {
      p_type: form.leave_type, p_start: form.start_date, p_end: form.end_date, p_ticket: form.govt_ticket,
      p_ticket_mode: form.govt_ticket ? form.ticket_mode : null, p_ticket_from: form.ticket_from, p_ticket_to: form.ticket_to, p_contact: form.contact, p_reason: form.reason,
    })
    if (submitError) setError(submitError.message)
    else { setForm({ ...form, start_date: '', end_date: '', reason: '' }); notify('Application submitted to the OC sanction desk.'); await onSubmitted() }
    setBusy(false)
  }
  return <><SectionTitle eyebrow="PERSONNEL APPLICATION" title="Apply for leave" description="Your identity and leave balance come from your signed-in account." />
    <div className="form-layout"><form className="panel leave-form" onSubmit={submit}><div className="form-section-head"><div><b>Application details</b><span>Fields marked with * are required.</span></div><span className="form-step">01 <i>/ 02</i></span></div>
      <div className="identity-card"><div className="avatar">{profile.full_name.slice(0, 1)}</div><div className="identity-main"><b>{profile.full_name}</b><span>{profile.rank} · F/No {profile.fno} · {profile.platoon || 'Platoon not set'}</span></div><span className="locked-chip"><Icon name="shield" /> verified</span></div>
      <div className="form-row"><label>Leave type *<select value={form.leave_type} onChange={(e) => setForm({ ...form, leave_type: e.target.value })}>{Object.entries(leaveTypes).map(([value, label]) => <option key={value} value={value}>{value === 'E_L' ? `${label} · ${policy.el_quota} days` : value === 'C_L' ? `${label} · ${policy.cl_quota} days` : label}</option>)}</select></label><div className="days-preview"><span>REQUESTED DAYS</span><b>{spanDays || '—'} <small>{spanDays === 1 ? 'day' : 'days'}</small></b><span>Calculated from dates</span></div></div>
      <div className="form-row"><label>From date *<input required type="date" min={`${policy.leave_year}-01-01`} max={`${policy.leave_year}-12-31`} value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /></label><label>To date *<input required type="date" min={form.start_date || `${policy.leave_year}-01-01`} max={`${policy.leave_year}-12-31`} value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} /></label></div>
      {form.leave_type === 'E_L_CL' && <div className="inline-note">The first five days count against C/L. Remaining days count against E/L.</div>}
      <div className="form-row"><label>Contact number<input type="tel" maxLength={40} value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} placeholder="Optional contact number" /></label><label>Reason for leave<textarea rows={2} maxLength={1000} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Add a brief reason (optional)" /></label></div>
      <label className="checkline"><input type="checkbox" checked={form.govt_ticket} onChange={(e) => setForm({ ...form, govt_ticket: e.target.checked })} /><span><b>Govt ticket required</b><small>Include your preferred route and mode.</small></span></label>
      {form.govt_ticket && <div className="ticket-fields"><label>Mode<select value={form.ticket_mode} onChange={(e) => setForm({ ...form, ticket_mode: e.target.value })}><option value="RAIL">Rail</option><option value="AIR">Air</option><option value="BUS">Bus</option></select></label><label>From<input required maxLength={100} value={form.ticket_from} onChange={(e) => setForm({ ...form, ticket_from: e.target.value })} /></label><label>To<input required maxLength={100} value={form.ticket_to} onChange={(e) => setForm({ ...form, ticket_to: e.target.value })} /></label></div>}
      <ErrorText>{error}</ErrorText><div className="form-footer"><span><Icon name="shield" /> Your F/No, rank and name are read-only.</span><button className="button primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit application'}<Icon name="arrow" /></button></div>
    </form>
    <aside className="apply-aside"><div className="panel mini-balance"><div className="eyebrow">YOUR BALANCE · {policy.leave_year}</div><h3>Available days</h3><div className="mini-bal-row"><span>E/L remaining</span><b>{balance.elLeft}<small> / {policy.el_quota}</small></b></div><div className="mini-bal-row"><span>C/L remaining</span><b>{balance.clLeft}<small> / {policy.cl_quota}</small></b></div><div className="mini-bal-foot">Balance-consuming leave updates after sanction.</div></div>
      <div className="panel suggestion-card"><div className="eyebrow">PLANNING ASSIST</div><h3>Find a suitable window</h3><p>Shows available date ranges that don’t overlap your existing leave.</p><button type="button" className="button secondary full" onClick={makeSuggestions}><Icon name="search" /> Suggest windows</button>{suggestions.length > 0 && <div className="suggestion-list">{suggestions.map((item) => <button key={item.start} type="button" onClick={() => setForm({ ...form, start_date: item.start, end_date: item.end })}><span>{niceDate(item.start)} – {niceDate(item.end)}</span><Icon name="arrow" /></button>)}</div>}</div>
      <div className="hint-card"><div className="hint-icon">i</div><p>Applications are checked against your remaining quota. The command team confirms rank minimums and the Coy seat cap when sanctioning.</p></div>
    </aside></div>
  </>
}

function MyStatus({ profile, leaves, policy, onChanged }: { profile: Profile; leaves: Leave[]; policy: LeavePolicy; onChanged: () => Promise<void> }) {
  const own = leaves.filter((item) => item.profile_id === profile.id)
  const balance = balanceFor(profile, leaves, policy)
  const preJune = (profile.balance_year === policy.leave_year ? profile.base_pre_june_days : 0) + own.filter((item) => item.status === 'SANCTIONED').reduce((sum, item) => sum + daysThrough(item.start_date, item.end_date, policy.early_cutoff, policy.leave_year) * ((item.el_days + item.cl_days) / item.days), 0)
  const targetTotal = policy.el_quota + policy.cl_quota
  const completion = Math.min(100, Math.round(balance.total / targetTotal * 100))
  return <><SectionTitle eyebrow="PERSONNEL SUMMARY" title="My status & balance" description="Your leave history, current decisions, and annual quota in one view." right={<span className="pill good">{profile.status}</span>} /><BalanceCards profile={profile} leaves={leaves} policy={policy} />
    <div className="milestone-status panel"><div><div className="eyebrow">{policy.leave_year} LEAVE PROGRESS</div><h3>Quota milestones</h3><p>Only sanctioned E/L and C/L count toward the early-year and annual targets. R/H, medical and special leave do not consume E/L or C/L.</p></div><div className="status-milestones"><div className="status-milestone"><div><span>By {niceDate(policy.early_cutoff)}</span><b>{Math.min(policy.pre_june_target, Math.floor(preJune))} / {policy.pre_june_target} days</b></div><div className="progress-track"><span style={{ width: `${Math.min(100, preJune / policy.pre_june_target * 100)}%` }} /></div></div><div className="status-milestone"><div><span>By 31 December {policy.leave_year}</span><b>{completion}% · {balance.total} / {targetTotal} days</b></div><div className="progress-track gold"><span style={{ width: `${completion}%` }} /></div></div></div></div>
    <SectionTitle eyebrow="PERSONAL RECORD" title="Application history" description={`${own.length} application${own.length === 1 ? '' : 's'} on your account.`} />
    <LeaveList leaves={own} ownerView onRefresh={onChanged} /></>
}

function PersonnelDirectory({ rows, loading, error, onRetry }: { rows: PersonnelEntry[]; loading: boolean; error: string; onRetry: () => void }) {
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const filtered = rows.filter((person) => [person.fno, person.rank, person.full_name, person.platoon].some((value) => value.toLowerCase().includes(query)))
  return <>
    <SectionTitle eyebrow="CRPF PERSONNEL" title="Personnel directory" description="Search active commando accounts by Force Number, name, rank, or platoon." />
    <section className="panel directory-panel">
      <div className="directory-head"><div><div className="eyebrow">ACTIVE PERSONNEL</div><h3>{rows.length} commando{rows.length === 1 ? '' : 's'}</h3></div>
        <div className="directory-controls"><label className="search-field"><Icon name="search" /><input aria-label="Search personnel" placeholder="Search personnel…" value={search} onChange={(event) => setSearch(event.target.value)} /></label></div>
      </div>
      {error && <div className="directory-error"><ErrorText>{error}</ErrorText><button className="button secondary" onClick={onRetry} disabled={loading}>{loading ? 'Loading…' : 'Retry'}</button></div>}
      {loading ? <div className="loading-line"><span className="loader small" /> Loading personnel directory</div> : filtered.length ? <div className="table-scroll"><table><thead><tr><th>Force Number</th><th>Rank</th><th>Name</th><th>Platoon</th></tr></thead><tbody>{filtered.map((person) => <tr key={person.id}><td><b>{person.fno}</b></td><td>{person.rank}</td><td>{person.full_name}</td><td>{person.platoon || '—'}</td></tr>)}</tbody></table></div> : <div className="empty-state"><div className="empty-icon"><Icon name="users" /></div><h3>{rows.length ? 'No personnel match' : 'No active personnel yet'}</h3><p>{rows.length ? 'Try a different name, Force Number, rank, or platoon.' : 'Active commando accounts will appear here.'}</p></div>}
    </section>
  </>
}

function LeaveList({ leaves, ownerView = false, onRefresh }: { leaves: Leave[]; ownerView?: boolean; onRefresh: () => Promise<void> }) {
  const [working, setWorking] = useState('')
  const cancel = async (id: string) => {
    setWorking(id); const { error } = await supabase!.rpc('cancel_my_leave', { p_id: id })
    if (error) window.alert(error.message); else await onRefresh()
    setWorking('')
  }
  if (!leaves.length) return <div className="empty-state"><div className="empty-icon"><Icon name="file" /></div><h3>No applications yet</h3><p>Your submitted leave applications will appear here.</p></div>
  return <div className="panel application-list">{leaves.map((item) => <article className="application-row" key={item.id}><div className="leave-date-box"><b>{new Date(`${item.start_date}T00:00:00`).getDate()}</b><span>{new Date(`${item.start_date}T00:00:00`).toLocaleString('en', { month: 'short' })}</span></div><div className="application-main"><div className="application-title"><b>{leaveLabel(item.leave_type)}</b><span className={`status-pill ${item.status.toLowerCase()}`}>{item.status}</span></div><div className="application-detail">{niceDate(item.start_date)} – {niceDate(item.end_date)} · {item.days} {item.days === 1 ? 'day' : 'days'}{ownerView ? '' : ` · ${item.full_name} (${item.rank} / ${item.fno})`}</div>{item.govt_ticket && <div className="application-detail ticket-note">Govt {item.ticket_mode}: {item.ticket_from} → {item.ticket_to}</div>}{item.reason && <div className="application-reason">“{item.reason}”</div>}{item.remarks && <div className="admin-note"><b>OC remarks:</b> {item.remarks}</div>}</div>{ownerView && item.status === 'PENDING' && <button className="button danger-light" disabled={working === item.id} onClick={() => void cancel(item.id)}>{working === item.id ? 'Cancelling…' : 'Cancel'}</button>}</article>)}</div>
}

function ApplyRequestsForm({ profile, leaves, policy, notify, onChanged }: { profile: Profile; leaves: Leave[]; policy: LeavePolicy; notify: (message: string) => void; onChanged: () => Promise<void> }) {
  const [type, setType] = useState('PROFILE_CORRECTION'); const [reason, setReason] = useState(''); const [payload, setPayload] = useState<Record<string, string>>({ field: 'Name' }); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    const { error: insertError } = await supabase!.from('requests').insert({ profile_id: profile.id, request_type: type, payload, reason })
    if (insertError) setError(insertError.message)
    else { setReason(''); setPayload({ field: 'Name' }); notify('Request sent to the command team.'); await onChanged() }
    setBusy(false)
  }
  return <form className="panel request-form" onSubmit={submit}><div className="eyebrow">NEW REQUEST</div><h3>Ask the admin</h3><label>Request type<select value={type} onChange={(e) => { setType(e.target.value); setPayload({ field: 'Name' }) }}>{Object.entries(requestTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    {type === 'PROFILE_CORRECTION' && <div className="form-row"><label>Field<select value={payload.field ?? 'Name'} onChange={(e) => setPayload({ ...payload, field: e.target.value })}><option>Name</option><option>Rank</option><option>Platoon</option></select></label><label>Requested value<input required value={payload.value ?? ''} onChange={(e) => setPayload({ ...payload, value: e.target.value })} /></label></div>}
    {type === 'PASSWORD_RESET' && <p className="inline-note">An administrator will issue a temporary password. You’ll need to change it at your next sign in.</p>}
    {type === 'LEAVE_CHANGE' && <><label>Application<select required value={payload.application_id ?? ''} onChange={(e) => setPayload({ ...payload, application_id: e.target.value })}><option value="">Choose application…</option>{leaves.filter((item) => item.status === 'PENDING').map((item) => <option key={item.id} value={item.id}>{niceDate(item.start_date)} – {niceDate(item.end_date)} · {item.status}</option>)}</select></label><label className="checkline"><input type="checkbox" checked={payload.cancel === 'true'} onChange={(e) => setPayload({ ...payload, cancel: String(e.target.checked) })} /><span><b>Cancel this application</b></span></label>{payload.cancel !== 'true' && <div className="form-row"><label>New from date<input required type="date" min={`${policy.leave_year}-01-01`} max={`${policy.leave_year}-12-31`} value={payload.start_date ?? ''} onChange={(e) => setPayload({ ...payload, start_date: e.target.value })} /></label><label>New to date<input required type="date" min={`${policy.leave_year}-01-01`} max={`${policy.leave_year}-12-31`} value={payload.end_date ?? ''} onChange={(e) => setPayload({ ...payload, end_date: e.target.value })} /></label></div>}</>}
    {type === 'BALANCE_CORRECTION' && <div className="form-row"><label>Leave type<select value={payload.leave_type ?? 'E_L'} onChange={(e) => setPayload({ ...payload, leave_type: e.target.value })}><option value="E_L">E/L</option><option value="C_L">C/L</option></select></label><label>Days to adjust<input required type="number" min="-75" max="75" value={payload.days ?? ''} onChange={(e) => setPayload({ ...payload, days: e.target.value })} /></label></div>}
    {type === 'TICKET_CHANGE' && <><label>Application<select required value={payload.application_id ?? ''} onChange={(e) => setPayload({ ...payload, application_id: e.target.value })}><option value="">Choose application…</option>{leaves.filter((item) => ['PENDING', 'SANCTIONED'].includes(item.status)).map((item) => <option key={item.id} value={item.id}>{niceDate(item.start_date)} – {niceDate(item.end_date)}</option>)}</select></label><div className="form-row"><label>Mode<select value={payload.ticket_mode ?? 'RAIL'} onChange={(e) => setPayload({ ...payload, ticket_mode: e.target.value })}><option value="RAIL">Rail</option><option value="AIR">Air</option><option value="BUS">Bus</option></select></label><label>From<input required value={payload.ticket_from ?? ''} onChange={(e) => setPayload({ ...payload, ticket_from: e.target.value })} /></label><label>To<input required value={payload.ticket_to ?? ''} onChange={(e) => setPayload({ ...payload, ticket_to: e.target.value })} /></label></div></>}
    <label>{type === 'GENERAL_QUERY' ? 'Your question' : 'Reason'}<textarea required rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Add context for the command team" /></label><ErrorText>{error}</ErrorText><button className="button primary full" disabled={busy}>{busy ? 'Sending…' : 'Submit request'}</button></form>
}

function RequestsPage({ profile, requests, leaves, policy, notify, onChanged }: { profile: Profile; requests: RequestRow[]; leaves: Leave[]; policy: LeavePolicy; notify: (message: string) => void; onChanged: () => Promise<void> }) {
  return <><SectionTitle eyebrow="PERSONNEL SUPPORT" title="My requests" description="Raise profile, leave, balance, ticket or access questions to the admin." />
    <div className="request-layout"><ApplyRequestsForm profile={profile} leaves={leaves} policy={policy} notify={notify} onChanged={onChanged} /><div><div className="request-list-head"><h3>Request history</h3><span>{requests.length} total</span></div>{requests.length ? <div className="panel request-history">{requests.map((item) => <article className="request-item" key={item.id}><div className="request-item-top"><b>{requestLabel(item.request_type)}</b><span className={`status-pill ${item.status.toLowerCase()}`}>{item.status}</span></div><p>{item.reason}</p><small>{new Date(item.created_at).toLocaleString('en-IN')}</small>{item.admin_remarks && <div className="admin-note"><b>Admin reply:</b> {item.admin_remarks}</div>}{item.thread?.length > 0 && <div className="thread-list">{item.thread.map((note, index) => <div key={`${note.at}-${index}`}><b>{note.by}</b><span>{note.message}</span><small>{new Date(note.at).toLocaleString('en-IN')}</small></div>)}</div>}{['OPEN', 'REPLIED'].includes(item.status) && <UserReply requestId={item.id} onChanged={onChanged} />}</article>)}</div> : <div className="empty-state compact"><p>Your requests and admin replies will appear here.</p></div>}</div></div>
  </>
}

function UserReply({ requestId, onChanged }: { requestId: string; onChanged: () => Promise<void> }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const send = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    const { error: replyError } = await supabase!.rpc('reply_my_request', { p_id: requestId, p_message: message })
    if (replyError) setError(replyError.message)
    else { setMessage(''); await onChanged() }
    setBusy(false)
  }
  return <form className="reply-form" onSubmit={send}><textarea rows={2} maxLength={2000} required placeholder="Add a reply to the command team" value={message} onChange={(event) => setMessage(event.target.value)} /><ErrorText>{error}</ErrorText><button className="button secondary" disabled={busy || !message.trim()}>{busy ? 'Sending…' : 'Send reply'}</button></form>
}

function SanctionDesk({ leaves, profiles, month, policy, statusFilter, setStatusFilter, notify, onChanged }: { leaves: Leave[]; profiles: Profile[]; month: string; policy: LeavePolicy; statusFilter: string; setStatusFilter: (value: string) => void; notify: (message: string) => void; onChanged: () => Promise<void> }) {
  const [override, setOverride] = useState(false); const [remarks, setRemarks] = useState<Record<string, string>>({}); const [working, setWorking] = useState(''); const [error, setError] = useState('')
  const filtered = leaves.filter((item) => (statusFilter === 'ALL' || item.status === statusFilter) && (month === 'all' || overlapsMonth(item, monthIndex(month), policy.leave_year)))
  const decide = async (item: Leave, status: 'SANCTIONED' | 'REJECTED') => {
    setError('')
    if (status === 'SANCTIONED' && override && !window.confirm('Use OC Emergency Override? The override use will be written to the audit log.')) return
    setWorking(item.id)
    const { error: decisionError } = await supabase!.rpc('admin_set_leave_status', { p_id: item.id, p_status: status, p_remarks: remarks[item.id] ?? '', p_emergency_override: status === 'SANCTIONED' && override })
    if (decisionError) setError(decisionError.message)
    else { notify(`Application ${status.toLowerCase()}.`); setRemarks({ ...remarks, [item.id]: '' }); await onChanged() }
    setWorking('')
  }
  const active = profiles.filter((item) => item.status === 'ACTIVE' && !item.deleted_at)
  return <><SectionTitle eyebrow="OC DECISION WORKSPACE" title="Sanction desk" description="Review applications with the current period’s seat cap and rank minimums in view." right={<div className="select-inline"><span>STATUS</span><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="PENDING">Pending</option><option value="SANCTIONED">Sanctioned</option><option value="REJECTED">Rejected</option><option value="ALL">All statuses</option></select></div>} />
    <div className="guardrail-bar"><div><span className="guardrail-dot" /><b>Sanction guardrails active</b><span>Seat and rank checks run again in the database when you sanction.</span></div><label className="override-toggle"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /><span>OC emergency override</span></label></div>
    <div className="rank-guard-grid">{Object.keys(policy.posted_strength).map((rank) => { const total = active.filter((person) => person.rank === rank).length; const away = new Set(leaves.filter((item) => item.rank === rank && item.status === 'SANCTIONED' && (month === 'all' || overlapsMonth(item, monthIndex(month), policy.leave_year))).map((item) => item.profile_id)).size; return <div key={rank}><span>{rank}</span><b>{Math.max(0, total - away)} <small>present</small></b><em>min {policy.minimum_present[rank]}</em></div> })}</div>
    <ErrorText>{error}</ErrorText><div className="sanction-list">{filtered.length ? filtered.map((item) => <article className="panel sanction-card" key={item.id}><div className="sanction-card-top"><div className="applicant"><div className="avatar pale">{item.full_name.slice(0, 1)}</div><div><b>{item.full_name}</b><span>{item.rank} · F/No {item.fno} · {item.platoon || 'Platoon not set'}</span></div></div><span className={`status-pill ${item.status.toLowerCase()}`}>{item.status}</span></div>
      <div className="sanction-summary"><div><span>LEAVE TYPE</span><b>{leaveLabel(item.leave_type)}</b></div><div><span>PERIOD</span><b>{niceDate(item.start_date)} – {niceDate(item.end_date)}</b></div><div><span>DURATION</span><b>{item.days} days</b></div></div>
      {item.govt_ticket && <div className="ticket-panel"><b>Govt ticket · {item.ticket_mode}</b><span>{item.ticket_from} → {item.ticket_to}</span></div>}{item.reason && <p className="reason-box">{item.reason}</p>}
      {item.status === 'PENDING' && <><label className="remarks-label">OC remarks (optional)<textarea rows={2} maxLength={1000} value={remarks[item.id] ?? ''} onChange={(e) => setRemarks({ ...remarks, [item.id]: e.target.value })} placeholder="Add remarks for the personnel record" /></label><div className="sanction-actions"><button className="button danger-light" disabled={working === item.id} onClick={() => void decide(item, 'REJECTED')}>Reject</button><button className="button primary" disabled={working === item.id} onClick={() => void decide(item, 'SANCTIONED')}>{working === item.id ? 'Processing…' : 'Sanction leave'}<Icon name="arrow" /></button></div></>}</article>) : <div className="empty-state"><div className="empty-icon"><Icon name="inbox" /></div><h3>No applications in this view</h3><p>Try another month or status.</p></div>}</div>
  </>
}

function RequestsInbox({ requests, notify, onChanged, onTempPassword }: { requests: RequestRow[]; notify: (message: string) => void; onChanged: () => Promise<void>; onTempPassword: (value: { fno: string; password: string }) => void }) {
  const [remarks, setRemarks] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(''); const [error, setError] = useState('')
  const decide = async (item: RequestRow, status: 'APPROVED' | 'REJECTED' | 'REPLIED' | 'CLOSED') => {
    setBusy(item.id); setError('')
    if (status === 'APPROVED' && item.request_type === 'PASSWORD_RESET' && item.profile_id) {
      const { data, error: resetError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'reset_password', id: item.profile_id } })
      if (resetError || data?.error) { setError(data?.error ?? resetError?.message ?? 'Password reset failed.'); setBusy(''); return }
      onTempPassword({ fno: (data as { fno: string }).fno, password: (data as { temporary_password: string }).temporary_password })
    }
    if (status === 'APPROVED' && item.request_type === 'ACCOUNT_ACCESS') {
      const user = { fno: String(item.payload.fno ?? ''), rank: String(item.payload.rank ?? ''), full_name: String(item.payload.full_name ?? ''), platoon: String(item.payload.platoon ?? ''), role: 'USER' }
      const { data, error: createError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'create_user', user } })
      if (createError || data?.error) { setError(data?.error ?? createError?.message ?? 'Account could not be created.'); setBusy(''); return }
      const created = (data as { user: { fno: string; temporary_password: string } }).user
      onTempPassword({ fno: created.fno, password: created.temporary_password })
    }
    const { error: rpcError } = await supabase!.rpc('admin_decide_request', { p_id: item.id, p_status: status, p_remarks: remarks[item.id] ?? '', p_reply: remarks[item.id] ?? '' })
    if (rpcError) setError(rpcError.message)
    else { notify(`Request ${status.toLowerCase()}.`); await onChanged() }
    setBusy('')
  }
  const ordered = [...requests].sort((a, b) => Number(['OPEN', 'REPLIED'].includes(b.status)) - Number(['OPEN', 'REPLIED'].includes(a.status)))
  return <><SectionTitle eyebrow="USER SUPPORT" title="Requests inbox" description="Review profile, password, leave, balance, ticket, access and general requests." right={<span className="pill warning">{requests.filter((item) => ['OPEN', 'REPLIED'].includes(item.status)).length} needs attention</span>} />
    <ErrorText>{error}</ErrorText><div className="inbox-list">{ordered.length ? ordered.map((item) => <article className="panel inbox-card" key={item.id}><div className="inbox-card-head"><div className="requester-avatar">{item.profile?.full_name?.slice(0, 1) ?? String(item.payload.full_name ?? '?').slice(0, 1)}</div><div><b>{item.profile?.full_name ?? String(item.payload.full_name ?? 'New account request')}</b><span>{item.profile ? `${item.profile.rank} · ${item.profile.fno}` : `F/No ${String(item.payload.fno ?? '')} · ${String(item.payload.rank ?? '')}`}</span></div><span className={`status-pill ${item.status.toLowerCase()}`}>{item.status}</span></div>
      <div className="inbox-type"><span>REQUEST</span><b>{requestLabel(item.request_type)}</b></div><p className="request-reason">{item.reason}</p><RequestPayload payload={item.payload} /><div className="request-date">Received {new Date(item.created_at).toLocaleString('en-IN')}</div>
      {item.admin_remarks && <div className="admin-note"><b>Previous reply:</b> {item.admin_remarks}</div>}{['OPEN', 'REPLIED'].includes(item.status) && <><label>Admin reply / decision notes<textarea rows={2} maxLength={2000} value={remarks[item.id] ?? ''} onChange={(e) => setRemarks({ ...remarks, [item.id]: e.target.value })} placeholder="Reply to the user or add decision notes" /></label><div className="inbox-actions"><button className="button secondary" disabled={busy === item.id} onClick={() => void decide(item, 'REPLIED')}>Reply</button>{item.request_type !== 'GENERAL_QUERY' && <button className="button primary" disabled={busy === item.id} onClick={() => void decide(item, 'APPROVED')}>Approve request</button>}<button className="button danger-light" disabled={busy === item.id} onClick={() => void decide(item, 'REJECTED')}>Reject</button><button className="button secondary" disabled={busy === item.id} onClick={() => void decide(item, 'CLOSED')}>Close</button></div></>}</article>) : <div className="empty-state"><div className="empty-icon"><Icon name="inbox" /></div><h3>Inbox is clear</h3><p>New user requests will appear here.</p></div>}</div>
  </>
}

function RequestPayload({ payload }: { payload: Record<string, string | number | boolean> }) {
  const entries = Object.entries(payload).filter(([key, value]) => !['full_name', 'fno', 'rank', 'contact'].includes(key) && value !== '' && value !== false)
  return entries.length ? <div className="payload-list">{entries.map(([key, value]) => <div key={key}><span>{key.replaceAll('_', ' ')}</span><b>{String(value)}</b></div>)}</div> : null
}

type UserForm = { fno: string; rank: string; full_name: string; platoon: string }

function UserManagement({ profiles, policy, search, setSearch, defaults, setDefaults, notify, onChanged, onTempPassword }: {
  profiles: Profile[]; policy: LeavePolicy; search: string; setSearch: (value: string) => void; defaults: UserForm; setDefaults: (value: UserForm) => void
  notify: (message: string) => void; onChanged: () => Promise<void>; onTempPassword: (value: { fno: string; password: string }) => void
}) {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [editing, setEditing] = useState<Profile | null>(null); const [editForm, setEditForm] = useState<UserForm>({ fno: '', rank: 'CT', full_name: '', platoon: '' })
  const [rankFilter, setRankFilter] = useState('ALL'); const [userStatusFilter, setUserStatusFilter] = useState('ALL')
  const live = profiles.filter((person) => !person.deleted_at)
  const rankCounts = Object.keys(policy.posted_strength).map((rank) => ({ rank, count: live.filter((person) => person.rank === rank && person.status !== 'INACTIVE').length }))
  const filtered = profiles.filter((person) => [person.fno, person.full_name, person.rank, person.platoon, person.status].join(' ').toLowerCase().includes(search.toLowerCase())
    && (rankFilter === 'ALL' || person.rank === rankFilter)
    && (userStatusFilter === 'ALL' || (userStatusFilter === 'DELETED' ? Boolean(person.deleted_at) : !person.deleted_at && person.status === userStatusFilter)))
  const createUser = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    const response = await supabase!.functions.invoke('coy-portal', { body: { op: 'create_user', user: defaults } })
    if (response.error || response.data?.error) {
      const capacity = response.data?.capacity as { rank: string; current: number; posted: number } | undefined
      if (capacity && window.confirm(`${capacity.rank} accounts would exceed the posted strength (${capacity.current}/${capacity.posted}). Create this account anyway?`)) {
        const retry = await supabase!.functions.invoke('coy-portal', { body: { op: 'create_user', user: defaults, force_capacity: true } })
        if (retry.error || retry.data?.error) setError(retry.data?.error ?? retry.error?.message ?? 'Could not create account.')
        else { const item = (retry.data as { user: { fno: string; temporary_password: string } }).user; onTempPassword({ fno: item.fno, password: item.temporary_password }); setDefaults({ ...defaults, fno: '', full_name: '', platoon: '' }); await onChanged() }
      } else setError(response.data?.error ?? response.error?.message ?? 'Could not create account.')
    } else { const item = (response.data as { user: { fno: string; temporary_password: string } }).user; onTempPassword({ fno: item.fno, password: item.temporary_password }); setDefaults({ ...defaults, fno: '', full_name: '', platoon: '' }); notify('User account created.'); await onChanged() }
    setBusy(false)
  }
  const importFile = async (file?: File) => {
    if (!file) return
    setError('')
    const rows = parseCsv(await file.text())
    if (rows.length < 2) { setError('CSV needs a header and at least one personnel row.'); return }
    const header = rows[0].map((value) => value.trim().toLowerCase().replaceAll(/[^a-z0-9]/g, ''))
    const at = (name: string) => header.findIndex((value) => value === name)
    const indexes = { fno: at('fno'), rank: at('rank'), full_name: at('name'), platoon: at('platoon') }
    if (Object.values(indexes).some((index) => index < 0)) { setError('CSV needs F/No, Rank, Name and Platoon columns.'); return }
    const users = rows.slice(1).filter((row) => row.some((cell) => cell.trim())).map((row) => ({ fno: row[indexes.fno], rank: row[indexes.rank], full_name: row[indexes.full_name], platoon: row[indexes.platoon] }))
    const postedTotal = Object.values(policy.posted_strength).reduce((sum, value) => sum + value, 0)
    if (users.length > postedTotal) { setError(`Import is limited to ${postedTotal} rows.`); return }
    const seen = new Set<string>(); const duplicates = users.filter((user) => { const id = user.fno.trim().toUpperCase(); if (seen.has(id)) return true; seen.add(id); return false })
    if (duplicates.length) { setError(`Duplicate F/No in CSV: ${duplicates.map((item) => item.fno).join(', ')}`); return }
    const additions = Object.keys(policy.posted_strength).map((rank) => ({ rank, count: users.filter((user) => user.rank.toUpperCase() === rank).length, current: profiles.filter((person) => person.rank === rank && !person.deleted_at && person.status !== 'INACTIVE').length, posted: policy.posted_strength[rank] }))
    const over = additions.filter((item) => item.current + item.count > item.posted)
    const forceCapacity = over.length > 0 && window.confirm(`This import exceeds posted strength in ${over.map((item) => `${item.rank} (${item.current + item.count}/${item.posted})`).join(', ')}. Continue?`)
    if (over.length && !forceCapacity) return
    setBusy(true)
    const { data, error: invokeError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'import_users', users, force_capacity: forceCapacity } })
    if (invokeError || data?.error) setError(data?.error ?? invokeError?.message ?? 'Import failed.')
    else {
      const results = (data as { results: { fno: string; ok: boolean; temporary_password?: string; error?: string }[] }).results
      const successful = results.filter((item) => item.ok)
      if (successful.length) downloadCredentials(successful.map((item) => [item.fno, item.temporary_password ?? '']), 'crpf-temporary-passwords.csv')
      const failures = results.filter((item) => !item.ok)
      if (failures.length) setError(`${successful.length} accounts created; ${failures.length} failed: ${failures.slice(0, 5).map((item) => `${item.fno}: ${item.error}`).join(' · ')}`)
      else notify(`${successful.length} user accounts created. Temporary passwords downloaded as CSV.`)
      await onChanged()
    }
    setBusy(false)
  }
  const openEdit = (person: Profile) => { setEditing(person); setEditForm({ fno: person.fno, rank: person.rank, full_name: person.full_name, platoon: person.platoon }) }
  const saveEdit = async (event: FormEvent) => {
    event.preventDefault(); if (!editing) return; setBusy(true); setError('')
    const { data, error: invokeError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'update_user', id: editing.id, ...editForm, status: editing.status } })
    if (invokeError || data?.error) setError(data?.error ?? invokeError?.message ?? 'Update failed.')
    else { setEditing(null); notify('Personnel account updated.'); await onChanged() }
    setBusy(false)
  }
  const setUserStatus = async (person: Profile, status: string) => {
    setBusy(true); setError('')
    const { data, error: invokeError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'update_user', id: person.id, status } })
    if (invokeError || data?.error) setError(data?.error ?? invokeError?.message ?? 'Account update failed.')
    else { notify(status === 'ACTIVE' ? 'Account activated.' : 'Account deactivated.'); await onChanged() }
    setBusy(false)
  }
  const reset = async (person: Profile) => {
    if (!window.confirm(`Issue a temporary password for ${person.fno}?`)) return
    setBusy(true); const { data, error: invokeError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'reset_password', id: person.id } })
    if (invokeError || data?.error) setError(data?.error ?? invokeError?.message ?? 'Password reset failed.')
    else onTempPassword({ fno: (data as { fno: string }).fno, password: (data as { temporary_password: string }).temporary_password })
    setBusy(false)
  }
  const unlock = async (person: Profile) => {
    setBusy(true); const { data, error: invokeError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'unlock_user', id: person.id } })
    if (invokeError || data?.error) setError(data?.error ?? invokeError?.message ?? 'Unlock failed.')
    else { notify('Account unlocked.'); await onChanged() }
    setBusy(false)
  }
  const softDelete = async (person: Profile) => {
    if (!window.confirm(`Soft-delete ${person.fno}? Their existing applications and audit history will remain.`)) return
    setBusy(true); setError('')
    const { data, error: invokeError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'update_user', id: person.id, status: 'INACTIVE', soft_delete: true } })
    if (invokeError || data?.error) setError(data?.error ?? invokeError?.message ?? 'Could not delete account.')
    else { notify('Account soft-deleted. Existing history is retained.'); await onChanged() }
    setBusy(false)
  }
  return <><SectionTitle eyebrow="PERSONNEL DIRECTORY" title="User management" description="Create and maintain personnel accounts. The nominal roll is not shown here." right={<button className="button secondary" onClick={() => exportUsers(profiles)}><Icon name="download" /> Export users</button>} />
    <div className="rank-count-grid">{rankCounts.map(({ rank, count }) => <div key={rank}><span>{rank}</span><b>{count}<small> / {policy.posted_strength[rank]}</small></b><div className="rank-count-bar"><i style={{ width: `${policy.posted_strength[rank] ? Math.min(100, count / policy.posted_strength[rank] * 100) : 0}%` }} /></div></div>)}</div>
    <ErrorText>{error}</ErrorText><div className="user-management-grid"><form onSubmit={createUser} className="panel create-user-panel"><div className="eyebrow">NEW PERSONNEL ACCOUNT</div><h3>Create a user</h3><p>A temporary password is issued and must be changed at first sign in.</p><label>Force Number<input required value={defaults.fno} onChange={(e) => setDefaults({ ...defaults, fno: e.target.value.toUpperCase() })} /></label><label>Full name<input required value={defaults.full_name} onChange={(e) => setDefaults({ ...defaults, full_name: e.target.value })} /></label><div className="form-row"><label>Rank<select value={defaults.rank} onChange={(e) => setDefaults({ ...defaults, rank: e.target.value })}>{ranks.map((rank) => <option key={rank}>{rank}</option>)}</select></label><label>Platoon<input value={defaults.platoon} onChange={(e) => setDefaults({ ...defaults, platoon: e.target.value })} /></label></div><button className="button primary full" disabled={busy}>Create user and issue password</button>
      <div className="csv-import"><div><b>Bulk import CSV</b><small>Required headers: F/No, Rank, Name, Platoon</small></div><label className="button secondary compact-button"><Icon name="download" /> Choose CSV<input type="file" accept=".csv,text/csv" hidden onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = '' }} /></label></div></form>
      <section className="panel directory-panel"><div className="directory-head"><div><div className="eyebrow">ACCOUNT DIRECTORY</div><h3>Personnel accounts <span>{profiles.length}</span></h3></div><div className="directory-controls"><div className="search-field"><Icon name="search" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find F/No, name, rank, platoon…" /></div><select aria-label="Filter by rank" value={rankFilter} onChange={(e) => setRankFilter(e.target.value)}><option value="ALL">All ranks</option>{ranks.map((rank) => <option key={rank}>{rank}</option>)}</select><select aria-label="Filter by status" value={userStatusFilter} onChange={(e) => setUserStatusFilter(e.target.value)}><option value="ALL">All statuses</option><option value="PENDING">Pending approval</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option><option value="LOCKED">Locked</option><option value="DELETED">Deleted</option></select></div></div>
        <div className="table-scroll"><table className="directory-table"><thead><tr><th>PERSONNEL</th><th>RANK / PLATOON</th><th>ROLE</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>{filtered.map((person) => <tr key={person.id} className={person.deleted_at ? 'muted-row' : ''}><td><div className="person-cell"><div className="avatar pale">{person.full_name.slice(0, 1)}</div><div><b>{person.full_name}</b><span>F/No {person.fno}</span></div></div></td><td>{person.rank}<small className="cell-muted">{person.platoon || '—'}</small></td><td><span className={`role-tag ${person.role.toLowerCase()}`}>{person.role}</span></td><td><span className={`status-pill ${person.status.toLowerCase()}`}>{person.deleted_at ? 'DELETED' : person.status}</span></td><td><div className="row-actions">{!person.deleted_at && <><button title="Edit user" onClick={() => openEdit(person)}>Edit</button><button title="Issue temporary password" onClick={() => void reset(person)}>Reset</button>{person.status === 'LOCKED' && <button onClick={() => void unlock(person)}>Unlock</button>}<button onClick={() => void setUserStatus(person, person.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE')}>{person.status === 'ACTIVE' ? 'Disable' : person.status === 'PENDING' ? 'Approve' : 'Enable'}</button><button title="Soft-delete account" onClick={() => void softDelete(person)}>Remove</button></>}</div></td></tr>)}{filtered.length === 0 && <tr><td colSpan={5} className="table-empty">No personnel match this search.</td></tr>}</tbody></table></div>
      </section></div>
    {editing && <div className="modal-backdrop" role="presentation"><form className="modal-card edit-modal" onSubmit={saveEdit} role="dialog" aria-modal="true"><button type="button" className="modal-close" onClick={() => setEditing(null)}>×</button><div className="eyebrow">PERSONNEL ACCOUNT</div><h2>Edit {editing.fno}</h2><label>Full name<input required value={editForm.full_name} onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })} /></label><div className="form-row"><label>Rank<select value={editForm.rank} onChange={(e) => setEditForm({ ...editForm, rank: e.target.value })}>{ranks.map((rank) => <option key={rank}>{rank}</option>)}</select></label><label>Platoon<input value={editForm.platoon} onChange={(e) => setEditForm({ ...editForm, platoon: e.target.value })} /></label></div><div className="modal-actions"><button type="button" className="button secondary" onClick={() => setEditing(null)}>Cancel</button><button className="button primary" disabled={busy}>Save changes</button></div></form></div>}
  </>
}

function AuditLog({ rows }: { rows: Record<string, unknown>[] }) {
  return <><SectionTitle eyebrow="ACCOUNTABILITY" title="Audit log" description="Read-only record of sign-ins, account changes, leave decisions and requests." /><div className="panel audit-panel"><div className="table-scroll"><table><thead><tr><th>WHEN</th><th>ACTOR</th><th>ACTION</th><th>TARGET</th><th>DETAIL</th></tr></thead><tbody>{rows.map((row) => <tr key={String(row.id)}><td>{new Date(String(row.at)).toLocaleString('en-IN')}</td><td>{String(row.actor_fno ?? 'System')}</td><td><span className="audit-action">{String(row.action).replaceAll('_', ' ')}</span></td><td>{String(row.target ?? '—')}</td><td>{JSON.stringify(row.after_data ?? row.metadata ?? {})}</td></tr>)}{rows.length === 0 && <tr><td colSpan={5} className="table-empty">No audit entries have been recorded yet.</td></tr>}</tbody></table></div></div></>
}

function parseCsv(text: string) {
  const rows: string[][] = []; let row: string[] = []; let value = ''; let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '"' && quoted && text[index + 1] === '"') { value += '"'; index += 1 }
    else if (char === '"') quoted = !quoted
    else if (char === ',' && !quoted) { row.push(value); value = '' }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[index + 1] === '\n') index += 1
      row.push(value); rows.push(row); row = []; value = ''
    } else value += char
  }
  if (value || row.length) { row.push(value); rows.push(row) }
  return rows.map((cells) => cells.map((cell) => cell.trim()))
}

function downloadCredentials(rows: string[][], fileName: string) {
  const content = ['F/No,Temporary Password', ...rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(','))].join('\r\n')
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a'); link.href = url; link.download = fileName; link.click(); URL.revokeObjectURL(url)
}

function exportUsers(rows: Profile[]) {
  const content = ['F/No,Rank,Name,Platoon,Role,Status', ...rows.map((person) => [person.fno, person.rank, person.full_name, person.platoon, person.role, person.deleted_at ? 'DELETED' : person.status].map((cell) => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(','))].join('\r\n')
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = 'crpf-user-directory.csv'; link.click(); URL.revokeObjectURL(url)
}

function exportCsv(rows: Leave[], fileName: string) {
  const content = ['F/No,Rank,Name,Platoon,Leave Type,From,To,Days,Status,Ticket,Reason,Remarks', ...rows.map((item) => [item.fno, item.rank, item.full_name, item.platoon, leaveLabel(item.leave_type), item.start_date, item.end_date, item.days, item.status, item.govt_ticket ? `${item.ticket_mode}:${item.ticket_from}-${item.ticket_to}` : '', item.reason, item.remarks].map((cell) => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(','))].join('\r\n')
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = fileName; link.click(); URL.revokeObjectURL(url)
}

export default App
