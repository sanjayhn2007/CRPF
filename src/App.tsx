import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from './lib/supabase'
import './App.css'
import './polish.css'
import './theme.css'
import './responsive-polish.css'
import { LanguageToggle } from './i18n'

type Role = 'USER' | 'ADMIN'
type Profile = {
  id: string; fno: string; email?: string | null; rank: string; full_name: string; platoon: string; role: Role; status: string
  base_el_used: number; base_cl_used: number; base_pre_june_days: number; balance_year: number; force_change_password: boolean; failed_login_attempts: number; deleted_at?: string | null
}
type PersonnelEntry = Pick<Profile, 'id' | 'fno' | 'rank' | 'full_name' | 'platoon'>
type RailTrainOption = { id: string; from: string; to: string; train_number: string; train_name: string; coach: string; serial: string; journey_date?: string }
type LeaveRouteChoice = 'HOME_TOWN_TO_DUTY_PLACE' | 'DUTY_PLACE_TO_HOME_TOWN' | 'BOTH_SIDE' | 'NIL'
const leaveRouteChoices: { value: LeaveRouteChoice; label: string }[] = [
  { value: 'HOME_TOWN_TO_DUTY_PLACE', label: 'Home town to duty place' },
  { value: 'DUTY_PLACE_TO_HOME_TOWN', label: 'Duty place to home town' },
  { value: 'BOTH_SIDE', label: 'Both side' },
  { value: 'NIL', label: 'NIL' },
]
type LeaveMonthType = 'E_L' | 'C_L'
type MonthlyLeaveDraft = { id: string; days: string; month: number | null }
const createMonthlyLeaveDraft = (): MonthlyLeaveDraft => ({ id: crypto.randomUUID(), days: '', month: null })
const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
type Leave = {
  id: string; application_group_id?: string | null; profile_id: string | null; fno: string; rank: string; full_name: string; platoon: string; leave_type: string
  start_date: string; end_date: string; days: number; el_days: number; cl_days: number; govt_ticket: boolean
  ticket_mode?: string | null; ticket_from?: string | null; ticket_to?: string | null; ticket_serial?: string | null
  ticket_train_number?: string | null; ticket_train_name?: string | null; ticket_coach?: string | null; return_ticket?: boolean
  ticket_trains?: RailTrainOption[] | null; return_trains?: RailTrainOption[] | null
  onward_ticket_date?: string | null; return_ticket_date?: string | null; return_ticket_from?: string | null; return_ticket_to?: string | null; return_ticket_serial?: string | null
  return_train_number?: string | null; return_train_name?: string | null; return_ticket_coach?: string | null
  flp_option?: LeaveRouteChoice | null; adflp_option?: LeaveRouteChoice | null; contact: string; reason: string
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

function groupLeaveApplications<T extends { id: string; application_group_id?: string | null; created_at?: string }>(rows: T[]) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const key = row.application_group_id ?? `single:${row.id}`
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return [...groups.values()].sort((a, b) => (b[0]?.created_at ?? '').localeCompare(a[0]?.created_at ?? ''))
}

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
const niceDate = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
const applicationPeriodLabel = (start: string, end: string) => {
  const first = new Date(`${start}T00:00:00Z`)
  const last = new Date(`${end}T00:00:00Z`)
  const isWholeMonth = !Number.isNaN(first.getTime()) && !Number.isNaN(last.getTime())
    && first.getUTCDate() === 1 && first.getUTCFullYear() === last.getUTCFullYear() && first.getUTCMonth() === last.getUTCMonth()
    && last.getUTCDate() === new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 0)).getUTCDate()
  return isWholeMonth ? first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : `${niceDate(start)} – ${niceDate(end)}`
}
const dateInputValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const createRailTrain = (): RailTrainOption => ({ id: crypto.randomUUID(), from: '', to: '', train_number: '', train_name: '', coach: '', serial: '', journey_date: '' })
const railTrainSummary = (train: Partial<RailTrainOption>) => `${train.journey_date ? `${niceDate(train.journey_date)} · ` : ''}${train.from ?? ''} → ${train.to ?? ''} · ${train.train_number ?? ''} · ${train.train_name ?? ''} · ${train.coach ?? ''}${train.serial ? ` · PNR ${train.serial}` : ''}`
const applicationTrainOptions = (item: Leave, direction: 'outbound' | 'return'): RailTrainOption[] => {
  if (direction === 'outbound' && item.ticket_trains?.length) return item.ticket_trains
  if (direction === 'return' && item.return_trains?.length) return item.return_trains
  if (direction === 'outbound' && item.ticket_train_number) return [{ id: 'legacy-outbound', from: item.ticket_from ?? '', to: item.ticket_to ?? '', train_number: item.ticket_train_number, train_name: item.ticket_train_name ?? '', coach: item.ticket_coach ?? '', serial: item.ticket_serial ?? '', journey_date: item.onward_ticket_date ?? '' }]
  if (direction === 'return' && item.return_train_number) return [{ id: 'legacy-return', from: item.return_ticket_from ?? '', to: item.return_ticket_to ?? '', train_number: item.return_train_number, train_name: item.return_train_name ?? '', coach: item.return_ticket_coach ?? '', serial: item.return_ticket_serial ?? '', journey_date: item.return_ticket_date ?? '' }]
  return []
}
const applicationTrainSummary = (item: Leave, direction: 'outbound' | 'return') => applicationTrainOptions(item, direction).map((train, index) => `${index + 1}. ${railTrainSummary(train)}`).join('  |  ')
function LeaveRouteChoices({ heading, name, value, onChange }: { heading: 'FLP' | 'ADFLP'; name: string; value: LeaveRouteChoice; onChange: (value: LeaveRouteChoice) => void }) {
  return <fieldset className="leave-route-choices"><legend>{heading}</legend><div className="leave-route-options">{leaveRouteChoices.map((choice) => <label key={choice.value}><input type="checkbox" name={name} value={choice.value} checked={value === choice.value} onChange={(event) => { if (event.target.checked) onChange(choice.value) }} /><span>{choice.label}</span></label>)}</div></fieldset>
}
export function RailTrainOptions({ title, options, onChange, minDate = dateInputValue(new Date()) }: { title: string; options: RailTrainOption[]; onChange: (options: RailTrainOption[]) => void; minDate?: string }) {
  const edit = (id: string, key: keyof Omit<RailTrainOption, 'id'>, value: string) => onChange(options.map((option) => option.id === id ? { ...option, [key]: value } : option))
  return <section className="rail-options-section" aria-label={title}>
    <div className="rail-options-heading"><h3>{title}</h3><span>Add each train and route that could work.</span></div>
    <div className="rail-options-list">{options.map((option, index) => <fieldset className="rail-option-card" key={option.id}><legend>Train option {index + 1}</legend>{options.length > 1 && <button type="button" className="rail-remove-option" aria-label={`Remove train option ${index + 1}`} onClick={() => onChange(options.filter((item) => item.id !== option.id))}>Remove</button>}<div className="public-field-grid">
      <label>From<input required maxLength={100} value={option.from} onChange={(event) => edit(option.id, 'from', event.target.value)} /></label>
      <label>To<input required maxLength={100} value={option.to} onChange={(event) => edit(option.id, 'to', event.target.value)} /></label>
      <label>Train number<input required maxLength={20} inputMode="numeric" value={option.train_number} onChange={(event) => edit(option.id, 'train_number', event.target.value)} /></label>
      <label>Train name<input required maxLength={100} value={option.train_name} onChange={(event) => edit(option.id, 'train_name', event.target.value)} /></label>
      <label>Coach class<select required value={option.coach} onChange={(event) => edit(option.id, 'coach', event.target.value)}><option value="">Choose coach</option><option value="1AC">1AC · First AC</option><option value="2AC">2AC · Second AC</option><option value="3AC">3AC · Third AC</option></select></label>
      <label>Journey date<input required type="date" min={minDate} value={option.journey_date ?? ''} onChange={(event) => edit(option.id, 'journey_date', event.target.value)} /></label>
      <label>Ticket serial / PNR (if issued)<input maxLength={50} value={option.serial} onChange={(event) => edit(option.id, 'serial', event.target.value)} /></label>
    </div></fieldset>)}</div>
    <button type="button" className="button secondary rail-add-train" disabled={options.length >= 8} onClick={() => onChange([...options, createRailTrain()])}><span aria-hidden="true">+</span> Add train option</button>
    {options.length >= 8 && <small className="rail-options-limit">You can add up to 8 train options.</small>}
  </section>
}
function PublicMonthlyLeaveSection({ type, leaves, year, onYearChange, onUpdate, onAdd, onRemove }: { type: LeaveMonthType; leaves: MonthlyLeaveDraft[]; year: number; onYearChange: (year: number) => void; onUpdate: (id: string, field: 'days' | 'month', value: string) => void; onAdd: () => void; onRemove: (id: string) => void }) {
  const casual = type === 'C_L'
  const label = casual ? 'Casual Leave' : 'Earned Leave'
  const years = [...new Set([...Array.from({ length: 51 }, (_, index) => 2000 + index), year])].sort((a, b) => a - b)
  return <fieldset className={`public-leave-calendar ${casual ? 'casual' : 'earned'}`}>
    <legend>{label} requests ({casual ? 'C/L' : 'E/L'})</legend>
    <label className="public-year-select">Leave year<select value={year} onChange={(event) => onYearChange(Number(event.target.value))}>{years.map((optionYear) => <option key={optionYear} value={optionYear}>{optionYear}</option>)}</select></label>
    <div className="leave-calendar-summary"><p>Enter days first, then choose the month.</p><b>{leaves.length} leave {leaves.length === 1 ? 'entry' : 'entries'}</b></div>
    <div className="monthly-leave-list">{leaves.map((leave, index) => <div className="monthly-leave-entry" key={leave.id}>
      <div className="monthly-leave-entry-heading"><b>{label} leave {index + 1}</b>{leaves.length > 1 && <button type="button" className="rail-remove-option" onClick={() => onRemove(leave.id)}>Remove</button>}</div>
      <div className="monthly-leave-entry-fields"><label>Leave days<input type="number" inputMode="numeric" min="1" step="1" placeholder="Enter days first" value={leave.days} onChange={(event) => onUpdate(leave.id, 'days', event.target.value)} /></label><label>Starting month<select disabled={!Number.isInteger(Number(leave.days)) || Number(leave.days) < 1} value={leave.month ?? ''} onChange={(event) => onUpdate(leave.id, 'month', event.target.value)}><option value="">Choose a starting month</option>{monthNames.map((month, monthIndex) => <option key={month} value={monthIndex + 1}>{month}</option>)}</select></label></div>
    </div>)}</div>
    <button type="button" className="button secondary add-leave-period" onClick={onAdd}><span aria-hidden="true">+</span> Add another {casual ? 'C/L' : 'E/L'} leave</button>
  </fieldset>
}
const leaveLabel = (value: string) => leaveTypes[value] ?? value.replaceAll('_', ' ')
const requestLabel = (value: string) => requestTypes[value] ?? value.replaceAll('_', ' ')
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
  const [authNotice, setAuthNotice] = useState('')
  const [booting, setBooting] = useState(Boolean(supabase))
  const [tab, setTab] = useState<Tab>('sanction')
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
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [createDefaults, setCreateDefaults] = useState<UserForm>({ fno: '', rank: 'CT', full_name: '', platoon: '' })
  const lastAction = useRef(0)
  const profileLoadId = useRef(0)
  const dataLoadId = useRef(0)

  const announce = useCallback((message: string) => {
    setToast(message)
    window.setTimeout(() => setToast(''), 4000)
  }, [])

  const loadProfile = useCallback(async (nextSession: Session | null) => {
    const requestId = ++profileLoadId.current
    if (!supabase || !nextSession) { setProfile(null); return }
    const intendedPortal = sessionStorage.getItem('crpf_google_portal')
    const { data, error } = await supabase.from('profiles').select('*').eq('id', nextSession.user.id).maybeSingle()
    if (requestId !== profileLoadId.current) return
    if (error) {
      setProfile(null)
      if (intendedPortal === 'admin' || isAdminRoute) {
        if (!isAdminRoute) window.history.replaceState(null, '', '/admin/login')
        setAuthNotice('Could not verify this administrator account. Please try again or contact an administrator.')
      }
      sessionStorage.removeItem('crpf_google_portal')
      await supabase.auth.signOut()
      return
    }
    if (!data || data.role !== 'ADMIN' || data.status !== 'ACTIVE' || data.deleted_at) {
      setProfile(null)
      if (intendedPortal === 'admin' || isAdminRoute) {
        if (!isAdminRoute) window.history.replaceState(null, '', '/admin/login')
        setAuthNotice(data?.role === 'ADMIN'
          ? 'This administrator account is not active. Ask an administrator to activate it in Supabase.'
          : 'This Google account is not provisioned as an administrator. Ask an administrator to add it in Supabase.')
      }
      sessionStorage.removeItem('crpf_google_portal')
      await supabase.auth.signOut()
      return
    }
    setAuthNotice('')
    sessionStorage.removeItem('crpf_google_portal')
    setTab(data.role === 'ADMIN' ? 'sanction' : 'apply')
    if (data.role === 'ADMIN' && !isAdminRoute) window.history.replaceState(null, '', '/admin/login')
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
      if (!next) { setProfile(null); setTab('overview') }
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
    if (!supabase || !session || !profile || profile.id !== session.user.id || profile.role !== 'ADMIN' || profile.status !== 'ACTIVE' || profile.deleted_at) return
    const requestId = ++dataLoadId.current
    const profileVersion = profileLoadId.current
    setLoading(true)
    setLoadError('')
    try {
      const { data, error } = await supabase.functions.invoke('coy-portal', { body: { op: 'admin_data' } })
      if (requestId !== dataLoadId.current || profileVersion !== profileLoadId.current) return
      if (error || data?.error || !data?.policy) {
        setLoadError(data?.error ?? await functionErrorMessage(error, 'Could not load the administrator data. Refresh and try again.'))
        return
      }
      setPolicy(data.policy as LeavePolicy)
      setLeaves((data.leaves ?? []) as Leave[])
      setRequests((data.requests ?? []) as RequestRow[])
      setProfiles((data.profiles ?? []) as Profile[])
      setAudit((data.audit ?? []) as Record<string, unknown>[])
    } catch (error) {
      if (requestId === dataLoadId.current && profileVersion === profileLoadId.current) {
        setLoadError(await functionErrorMessage(error, 'Could not load the administrator data. Check your connection and retry.'))
      }
    } finally {
      if (requestId === dataLoadId.current && profileVersion === profileLoadId.current) setLoading(false)
    }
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



  if (booting) return <div className="full-loader"><span className="loader" /> Loading your secure portal…</div>
  if (!isSupabaseConfigured || !supabase) return <SetupScreen />
  if (!session || !profile) return isAdminRoute ? <LoginScreen portal="admin" onSignedIn={onSignedIn} authNotice={authNotice} /> : <PublicLeavePortal />
  if (profile.id !== session.user.id) return <div className="full-loader"><span className="loader" /> Loading your secure portal…</div>
  if (profile.status === 'LOCKED') return <LockedScreen fno={profile.fno} onLogout={() => void supabase.auth.signOut()} />
  if (profile.status === 'PENDING') return <AwaitingApprovalScreen fno={profile.fno} onLogout={() => void supabase.auth.signOut()} />
  if (!policy) return <PolicyLoadError busy={loading} error={loadError} onRetry={() => void refreshData()} onLogout={() => void supabase.auth.signOut()} />

  const isAdmin = profile.role === 'ADMIN'
  const openRequests = requests.filter((item) => item.status === 'OPEN').length
  const navItems: { id: Tab; label: string; mobileLabel: string; icon: string; badge?: number }[] = isAdmin
    ? [
        { id: 'overview', label: 'Overview', mobileLabel: 'Home', icon: 'grid' }, { id: 'sanction', label: 'Applications', mobileLabel: 'Apps', icon: 'clock' },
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
          <div className="sidebar-foot">CRPF PERSONNEL LEAVE<br />Access is recorded for audit.</div>
        </div>
      </aside>
      <main className="main-content">
        <header className="topbar">
          <div><div className="eyebrow">{isAdmin ? 'COMMAND · ADMINISTRATOR' : 'CRPF PERSONNEL · SELF SERVICE'}</div><h1>{navItems.find((item) => item.id === tab)?.label ?? 'Coy leave portal'}</h1></div>
          <div className="topbar-actions"><LanguageToggle />{isAdmin && <button className="button secondary admin-refresh" aria-label="Refresh portal data" title="Refresh portal data" onClick={() => void refreshData()} disabled={loading}><span className="refresh-full">{loading ? 'Refreshing…' : 'Refresh'}</span><span className="refresh-compact" aria-hidden="true">↻</span></button>}
            <div className="top-user"><span className="online-dot" /><span>{profile.role === 'ADMIN' ? 'COMMAND ADMIN' : 'ACTIVE PERSONNEL'}</span></div></div>
        </header>
        {loadError && isAdmin && <div className="page-pad portal-alert-wrap"><div className="portal-load-alert" role="alert"><span className="portal-load-alert-icon"><Icon name="file" /></span><div className="portal-load-alert-copy"><strong>Couldn’t load administrator data</strong><span>{loadError}</span></div><button className="button secondary compact-button" onClick={() => void refreshData()} disabled={loading}>{loading ? 'Retrying…' : 'Refresh'}</button></div></div>}
        <div className="page-pad">
          {tab === 'overview' && isAdmin && <Overview profile={profile} profiles={profiles} leaves={leaves} onReview={() => setTab('sanction')} onExport={() => exportCsv(leaves, 'crpf-applications.csv')} />}
          {tab === 'apply' && !isAdmin && <ApplyLeave profile={profile} leaves={leaves} policy={policy} notify={announce} onSubmitted={refreshData} />}
          {tab === 'status' && !isAdmin && <MyStatus profile={profile} leaves={leaves} policy={policy} onChanged={refreshData} />}
          {tab === 'personnel' && !isAdmin && <PersonnelDirectory rows={personnel} loading={personnelLoading} error={personnelError} onRetry={() => void loadPersonnel()} />}
          {tab === 'my-requests' && !isAdmin && <RequestsPage profile={profile} requests={requests.filter((item) => item.profile_id === profile.id)} leaves={leaves.filter((item) => item.profile_id === profile.id)} policy={policy} notify={announce} onChanged={refreshData} />}
          {tab === 'sanction' && isAdmin && <SanctionDesk leaves={leaves} statusFilter={statusFilter} setStatusFilter={setStatusFilter} notify={announce} onChanged={refreshData} />}
          {tab === 'inbox' && isAdmin && <RequestsInbox requests={requests.filter((item) => ['OPEN', 'REPLIED'].includes(item.status))} notify={announce} onChanged={refreshData} />}
          {tab === 'users' && isAdmin && <UserManagement profiles={profiles} leaves={leaves} policy={policy} search={search} setSearch={setSearch} defaults={createDefaults} setDefaults={setCreateDefaults} notify={announce} onChanged={refreshData} />}
          {tab === 'audit' && isAdmin && <AuditLog rows={audit} />}
          {loading && <div className="loading-line"><span className="loader small" /> Syncing latest records</div>}
        </div>
      </main>
      {toast && <div className="toast" role="status">{toast}</div>}

    </div>
  )
}

function PolicyLoadError({ busy, error, onRetry, onLogout }: { busy: boolean; error: string; onRetry: () => void; onLogout: () => void }) {
  return <div className="auth-screen"><div className="auth-card centered"><div className="lock-mark"><Icon name="file" /></div><div className="eyebrow">PORTAL DATA UNAVAILABLE</div><h1>Could not load admin data</h1><p>{error || 'The portal could not load the latest administrator data. Retry the database request, or sign out and try again.'}</p><button className="button primary full" disabled={busy} onClick={onRetry}>{busy ? 'Retrying…' : 'Retry'}</button><button className="text-button full" onClick={onLogout}>Sign out</button></div></div>
}

function SetupScreen() {
  return <div className="auth-screen"><div className="auth-card"><CrpfLogo className="large" /><div className="eyebrow">CRPF COY LEAVE</div><h1>Portal setup required</h1><p>Set the Supabase project URL and publishable key in <code>.env.local</code>, then restart Vite.</p><pre>VITE_SUPABASE_URL=https://your-project.supabase.co<br />VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_…</pre></div></div>
}

function PublicLeavePortal() {
  const [policy, setPolicy] = useState<{ leave_year: number; el_quota: number; cl_quota: number } | null>(null)
  const initialForm = () => ({ full_name: '', fno: '', rank: 'CT', platoon: '', contact: '', flp_option: 'NIL' as LeaveRouteChoice, adflp_option: 'NIL' as LeaveRouteChoice })
  const [form, setForm] = useState(initialForm)
  const [leaveEntries, setLeaveEntries] = useState<Record<LeaveMonthType, MonthlyLeaveDraft[]>>({ E_L: [createMonthlyLeaveDraft()], C_L: [createMonthlyLeaveDraft()] })
  const [selectedYears, setSelectedYears] = useState<Record<LeaveMonthType, number | null>>({ E_L: null, C_L: null })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showSubmissionSuccess, setShowSubmissionSuccess] = useState(false)
  const [trackedFno, setTrackedFno] = useState('')
  const [trackedContact, setTrackedContact] = useState('')
  const [trackingInput, setTrackingInput] = useState('')
  const [trackingContactInput, setTrackingContactInput] = useState('')
  const [applicationStatuses, setApplicationStatuses] = useState<{ id: string; application_group_id?: string | null; status: string; remarks: string; start_date: string; end_date: string; leave_type: string; flp_option?: LeaveRouteChoice | null; adflp_option?: LeaveRouteChoice | null }[]>([])
  const [statusLoading, setStatusLoading] = useState(false)
  const [statusError, setStatusError] = useState('')
  const loadApplicationStatus = useCallback(async (fno: string, contact: string) => {
    setStatusLoading(true)
    try {
      const { data, error: invokeError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'guest_leave_status', fno, contact } })
      if (invokeError || data?.error || !Array.isArray(data?.applications)) {
        setStatusError(data?.error ?? await functionErrorMessage(invokeError, 'Could not check your application status.'))
      } else {
        setApplicationStatuses(data.applications)
        setStatusError('')
      }
    } catch (error) {
      setStatusError(await functionErrorMessage(error, 'Could not check your application status. Check your connection and retry.'))
    } finally {
      setStatusLoading(false)
    }
  }, [])
  useEffect(() => {
    if (trackedFno && trackedContact) void Promise.resolve().then(() => loadApplicationStatus(trackedFno, trackedContact))
    void supabase?.functions.invoke('coy-portal', { body: { op: 'public_policy' } }).then(({ data, error: invokeError }) => {
      if (invokeError || !data?.policy) setError('Leave details are temporarily unavailable. Please try again later.')
      else setPolicy(data.policy as { leave_year: number; el_quota: number; cl_quota: number })
    }).catch(() => setError('Leave details are temporarily unavailable. Please try again later.'))
  }, [trackedFno, trackedContact, loadApplicationStatus])
  useEffect(() => {
    if (!trackedFno || !trackedContact || !applicationStatuses.some((application) => application.status === 'PENDING')) return
    const timer = window.setInterval(() => void loadApplicationStatus(trackedFno, trackedContact), 12_000)
    return () => window.clearInterval(timer)
  }, [trackedFno, trackedContact, applicationStatuses, loadApplicationStatus])
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError(''); setBusy(true)
    if (!policy) { setError('Leave details are temporarily unavailable. Please try again later.'); setBusy(false); return }
    const allEntries = (['E_L', 'C_L'] as const).flatMap((leave_type) => leaveEntries[leave_type].map((entry) => ({ leave_type, entry })))
    if (allEntries.some(({ entry }) => (entry.days !== '' || entry.month !== null) && (!entry.days || entry.month === null))) {
      setError('Enter the leave days and choose a month for each leave entry.'); setBusy(false); return
    }
    const selectedEntries = allEntries.filter(({ entry }) => entry.days !== '' && entry.month !== null)
    if (!selectedEntries.length) { setError('Add at least one E/L or C/L leave entry.'); setBusy(false); return }
    const requested = selectedEntries.map(({ leave_type, entry }) => {
      const applicationYear = selectedYears[leave_type] ?? policy.leave_year
      const month = entry.month!
      const days = Number(entry.days)
      const monthString = String(month).padStart(2, '0')
      const endDate = new Date(Date.UTC(applicationYear, month - 1, days)).toISOString().slice(0, 10)
      return { leave_type, start_date: `${applicationYear}-${monthString}-01`, end_date: endDate, requested_days: days }
    })
    if (requested.some((period) => !Number.isSafeInteger(period.requested_days) || period.requested_days < 1)) {
      setError('Leave days must be a positive whole number.'); setBusy(false); return
    }
    try {
      const { data, error: invokeError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'submit_guest_leave_batch', application: { ...form, reason: '', periods: requested, fno: form.fno.trim().toUpperCase(), full_name: form.full_name.trim(), platoon: form.platoon.trim(), contact: form.contact.trim() } } })
      if (invokeError || data?.error || !Array.isArray(data?.application_ids) || !data.application_ids.length) setError(data?.error ?? await functionErrorMessage(invokeError, 'Could not submit your applications. Check the details and try again.'))
      else {
        const ids = data.application_ids.map(String)
        setTrackedFno(form.fno.trim().toUpperCase())
        setTrackedContact(form.contact.trim())
        setTrackingInput(form.fno.trim().toUpperCase())
        setTrackingContactInput(form.contact.trim())
        setApplicationStatuses(requested.map((period, index) => ({ id: ids[index], application_group_id: data.application_group_id ?? null, status: 'PENDING', remarks: '', start_date: period.start_date, end_date: period.end_date, leave_type: period.leave_type, flp_option: form.flp_option, adflp_option: form.adflp_option })))
        setShowSubmissionSuccess(true)
      }
    } catch (error) {
      setError(await functionErrorMessage(error, 'Could not submit your applications. Check your connection and try again.'))
    } finally {
      setBusy(false)
    }
  }
  const trackApplications = (event: FormEvent) => { event.preventDefault(); setStatusError(''); setApplicationStatuses([]); setTrackedFno(trackingInput.trim().toUpperCase()); setTrackedContact(trackingContactInput.trim()) }
  const addLeaveEntry = (type: LeaveMonthType) => setLeaveEntries((current) => ({ ...current, [type]: [...current[type], createMonthlyLeaveDraft()] }))
  const updateLeaveEntry = (type: LeaveMonthType, id: string, field: 'days' | 'month', value: string) => setLeaveEntries((current) => ({
    ...current,
    [type]: current[type].map((entry) => entry.id === id ? { ...entry, [field]: field === 'days' ? value : value ? Number(value) : null } : entry),
  }))
  const removeLeaveEntry = (type: LeaveMonthType, id: string) => setLeaveEntries((current) => ({ ...current, [type]: current[type].filter((entry) => entry.id !== id) }))
  const yearFor = (type: LeaveMonthType) => selectedYears[type] ?? policy?.leave_year ?? new Date().getFullYear()
  const changeYear = (type: LeaveMonthType, year: number) => setSelectedYears((current) => ({ ...current, [type]: year }))
  return <main className="public-portal">
    <header className="public-header"><a className="public-brand" href="/"><CrpfLogo /><span><b>CRPF · COY LEAVE</b><small>PERSONNEL SERVICES</small></span></a><div className="public-header-actions"><LanguageToggle /><a className="admin-entry" href="/admin/login">Administrator sign in</a></div></header>
    <section className="public-hero"><div className="public-hero-copy"><div className="eyebrow">CENTRAL RESERVE POLICE FORCE</div><h1><strong>A Legacy of</strong><br /><em>Courage, Service &amp; Sacrifice</em></h1><p>A simple service for personnel to apply for leave. No account or password is needed.</p></div><CrpfLogo className="public-hero-emblem" /></section>
    <section className="public-form-wrap"><div className="public-form-heading"><div><div className="eyebrow">PERSONNEL SERVICES</div><h2 className="application-legacy-heading">A Legacy of Courage, Service &amp; Sacrifice</h2><h3>Leave application</h3><p>Enter your details and select the months requested. No account or password is needed.</p></div></div>
      <form className="public-status-lookup" onSubmit={trackApplications}><div className="status-lookup-copy"><b>Check application status</b><span>Enter the Force Number and contact number used in the application.</span></div><label>Force Number<input required maxLength={24} autoComplete="off" value={trackingInput} onChange={(event) => setTrackingInput(event.target.value.toUpperCase())} /></label><label>Contact number<input required type="tel" maxLength={20} autoComplete="tel" value={trackingContactInput} onChange={(event) => setTrackingContactInput(event.target.value)} /></label><button className="button secondary" disabled={statusLoading}>{statusLoading ? 'Checking…' : 'Check status'}</button></form>
      {trackedFno && <div className="submission-success public-batch-status" role="status" aria-busy={statusLoading}>
        <div className={`success-mark ${applicationStatuses.some((application) => application.status === 'REJECTED') ? 'rejected' : ''}`}>{applicationStatuses.length > 0 && applicationStatuses.every((application) => application.status === 'SANCTIONED') ? '✓' : applicationStatuses.some((application) => application.status === 'REJECTED') ? '!' : '…'}</div>
        <h2>{statusLoading ? 'Checking application status…' : statusError ? 'Could not check application status' : applicationStatuses.length === 0 ? 'No applications found' : applicationStatuses.some((application) => application.status === 'PENDING') ? 'Waiting for approval' : applicationStatuses.some((application) => application.status === 'REJECTED') ? 'Applications reviewed' : 'Applications approved'}</h2>
        <p>Application status for Force Number {trackedFno}. All leave periods in a submission share one review decision.</p>
        <div className="public-batch-status-list">{groupLeaveApplications(applicationStatuses).map((group, index) => { const first = group[0]; return <article className="public-batch-status-card grouped-status-card" key={first.application_group_id ?? first.id}><div><b>Application {index + 1}</b>{group.map((application) => <div className="grouped-status-period" key={application.id}><span>{leaveLabel(application.leave_type)} · {applicationPeriodLabel(application.start_date, application.end_date)}</span><small>FLP: {leaveRouteChoices.find((choice) => choice.value === application.flp_option)?.label ?? 'NIL'} · ADFLP: {leaveRouteChoices.find((choice) => choice.value === application.adflp_option)?.label ?? 'NIL'}</small></div>)}</div><span className={`status-pill ${first.status.toLowerCase()}`}>{first.status}</span>{group.find((application) => application.remarks)?.remarks && <p>{group.find((application) => application.remarks)?.remarks}</p>}</article> })}</div>
        {statusError && <ErrorText>{statusError}</ErrorText>}
        {applicationStatuses.some((application) => application.status === 'PENDING') && <button className="button secondary" type="button" disabled={statusLoading} onClick={() => void loadApplicationStatus(trackedFno, trackedContact)}>{statusLoading ? 'Checking…' : 'Refresh status'}</button>}
      </div>}
      <form className="public-form" onSubmit={(event) => void submit(event)}>
        <div className="public-field-grid"><label>Full name<input required maxLength={120} autoComplete="name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></label><label>Force Number<input required maxLength={24} value={form.fno} onChange={(e) => setForm({ ...form, fno: e.target.value.toUpperCase() })} /></label><label>Rank<select value={form.rank} onChange={(e) => setForm({ ...form, rank: e.target.value })}>{ranks.map((rank) => <option key={rank}>{rank}</option>)}</select></label><label>Platoon<input maxLength={40} value={form.platoon} onChange={(e) => setForm({ ...form, platoon: e.target.value })} /></label><label>Contact number<input required type="tel" maxLength={20} autoComplete="tel" value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} /></label></div>
        <div className="public-calendar-sections">
          <PublicMonthlyLeaveSection type="E_L" leaves={leaveEntries.E_L} year={yearFor('E_L')} onYearChange={(year) => changeYear('E_L', year)} onUpdate={(id, field, value) => updateLeaveEntry('E_L', id, field, value)} onAdd={() => addLeaveEntry('E_L')} onRemove={(id) => removeLeaveEntry('E_L', id)} />
          <PublicMonthlyLeaveSection type="C_L" leaves={leaveEntries.C_L} year={yearFor('C_L')} onYearChange={(year) => changeYear('C_L', year)} onUpdate={(id, field, value) => updateLeaveEntry('C_L', id, field, value)} onAdd={() => addLeaveEntry('C_L')} onRemove={(id) => removeLeaveEntry('C_L', id)} />
        </div>
        <p className="public-period-help">Enter the leave days first, then choose the starting month. If leave continues past that month, remaining days continue into the next month. Add multiple E/L and C/L entries if needed.</p>
        <div className="leave-route-choice-grid"><LeaveRouteChoices heading="FLP" name="public-flp" value={form.flp_option} onChange={(flp_option) => setForm({ ...form, flp_option })} /><LeaveRouteChoices heading="ADFLP" name="public-adflp" value={form.adflp_option} onChange={(adflp_option) => setForm({ ...form, adflp_option })} /></div>
        <ErrorText>{error}</ErrorText><button className="button primary public-submit" disabled={busy || !policy}>{busy ? 'Submitting…' : 'Submit application'}<Icon name="arrow" /></button><p className="public-privacy"><Icon name="shield" /> Your details are shared with authorized command staff to process this leave application.</p>
      </form>
    </section>{showSubmissionSuccess && <div className="modal-backdrop submission-success-backdrop" role="presentation" onClick={() => setShowSubmissionSuccess(false)}><section className="modal-card submission-success-modal" role="dialog" aria-modal="true" aria-labelledby="submission-success-title" onClick={(event) => event.stopPropagation()}><div className="submission-success-badge" aria-hidden="true">✓</div><div className="eyebrow">LEAVE REQUEST RECEIVED</div><h2 id="submission-success-title">APPLICATION SUBMITTED, BOSS!</h2><p>Your application has been sent to the admin for review.</p><button className="button primary full" type="button" autoFocus onClick={() => setShowSubmissionSuccess(false)}>Okay</button></section></div>}<footer className="public-footer">Central Reserve Police Force · Personnel leave services</footer>
  </main>
}

function LoginScreen({ portal, onSignedIn, authNotice = '' }: { portal: 'admin'; onSignedIn: (session: Session) => Promise<void>; authNotice?: string }) {
  const [fno, setFno] = useState(''); const [password, setPassword] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const signInWithGoogle = async () => {
    setBusy(true); setError(''); sessionStorage.setItem('crpf_google_portal', portal)
    const { error: oauthError } = await supabase!.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${window.location.origin}/` } })
    if (oauthError) { sessionStorage.removeItem('crpf_google_portal'); setError(oauthError.message); setBusy(false) }
  }
  const signIn = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    const { data, error: invokeError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'login', fno, password, audience: 'admin' } })
    if (invokeError || data?.error || !data?.session) { setError(data?.error ?? await functionErrorMessage(invokeError, 'Unable to sign in.')); setBusy(false); return }
    const { data: sessionData, error: sessionError } = await supabase!.auth.setSession(data.session)
    if (sessionError || !sessionData.session) { setError(sessionError?.message ?? 'Could not establish a session.'); setBusy(false); return }
    await onSignedIn(sessionData.session); setBusy(false)
  }
  return <div className="auth-screen"><div className="auth-aside"><div className="auth-aside-inner"><CrpfLogo className="inverse" /><div className="eyebrow">CENTRAL RESERVE POLICE FORCE</div><h1><strong>A Legacy of</strong><br /><em>Courage, Service &amp; Sacrifice</em></h1><p>For command staff to review personnel leave applications.</p></div></div><div className="auth-main"><div className="auth-card">
    <div className="auth-card-actions"><LanguageToggle /><a className="text-button" href="/">Leave application</a></div><div className="brand-mobile"><CrpfLogo /><strong>CRPF · COY LEAVE</strong></div><h1 className="auth-mobile-legacy"><strong>A Legacy of</strong><br /><em>Courage, Service &amp; Sacrifice</em></h1>{authNotice && <div className="alert alert-error" role="alert">{authNotice}</div>}
    <div className="eyebrow">ADMINISTRATOR ACCESS</div><h2>Admin sign in</h2><p className="auth-copy">Sign in with your Force Number and password.</p><p className="admin-access-note">Only accounts marked <b>ADMIN</b> and <b>ACTIVE</b> in Supabase can sign in here.</p><form onSubmit={(event) => void signIn(event)} className="form-stack">
      <label>Force Number<div className="input-icon"><span>F/No</span><input required autoFocus autoComplete="username" value={fno} onChange={(e) => setFno(e.target.value.toUpperCase())} placeholder="Enter your F/No" /></div></label><label>Password<input required type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your password" /></label>
      <ErrorText>{error}</ErrorText><button className="button primary full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<Icon name="arrow" /></button><div className="auth-divider">or</div><button type="button" className="button secondary full" disabled={busy} onClick={() => void signInWithGoogle()}>Continue with Google</button>
    </form><div className="auth-privacy"><Icon name="shield" /> Your access and administrative actions are logged securely.</div>
  </div></div></div>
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

function Overview({ profile, profiles, leaves, onReview, onExport }: { profile: Profile; profiles: Profile[]; leaves: Leave[]; onReview: () => void; onExport: () => void }) {
  const applications = groupLeaveApplications(leaves)
  const activeCount = profiles.filter((person) => person.role === 'USER' && person.status === 'ACTIVE' && !person.deleted_at).length
  const pending = applications.filter((group) => group[0]?.status === 'PENDING').length
  const approved = applications.filter((group) => group[0]?.status === 'SANCTIONED').length
  const rejected = applications.filter((group) => group[0]?.status === 'REJECTED').length
  const recent = applications.slice(0, 10)
  return <div className="dashboard-view">
    <SectionTitle eyebrow="ADMIN HOME" title={`Hello, ${profile.full_name.split(' ')[0]}`} description="Review leave applications and personnel records from one place." right={<><button className="button secondary" onClick={onExport}><Icon name="download" /> Export all</button><button className="button primary" onClick={onReview}>View applications</button></>} />
    <div className="metrics-grid"><MetricCard label="Waiting for review" value={pending} note="applications needing a decision" icon="inbox" accent="olive" /><MetricCard label="Approved" value={approved} note="all recorded applications" icon="shield" /><MetricCard label="Not approved" value={rejected} note="all recorded applications" icon="file" accent="amber" /><MetricCard label="Active personnel" value={activeCount} note="current personnel records" icon="users" /></div>
    <section className="panel simple-applications"><div className="panel-heading"><div><div className="eyebrow">LATEST ACTIVITY</div><h3>Recent applications</h3><p>Dates are shown as submitted. All application years are included.</p></div><button className="button secondary" onClick={onReview}>See all applications</button></div>
      {recent.length ? <div className="admin-recent-list">{recent.map((group) => { const item = group[0]; return <article className="admin-recent-row" key={item.application_group_id ?? item.id}><div><b>{item.full_name}</b><small>{item.rank} · F/No {item.fno}</small></div><div><b>{group.length > 1 ? `${group.length} leave periods` : leaveLabel(item.leave_type)}</b>{group.map((period) => <small key={period.id}>{leaveLabel(period.leave_type)} · {applicationPeriodLabel(period.start_date, period.end_date)}</small>)}<small>FLP: {leaveRouteChoices.find((choice) => choice.value === item.flp_option)?.label ?? 'NIL'} · ADFLP: {leaveRouteChoices.find((choice) => choice.value === item.adflp_option)?.label ?? 'NIL'}</small>{item.govt_ticket && <small className="recent-ticket-summary">Rail · {applicationTrainSummary(item, 'outbound')}{item.return_ticket ? ` · Return ${item.return_ticket_date ? niceDate(item.return_ticket_date) : ''}: ${applicationTrainSummary(item, 'return')}` : ''}</small>}</div><small>Submitted {new Date(item.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</small><span className={`status-pill ${item.status.toLowerCase()}`}>{item.status}</span></article> })}</div> : <div className="empty-state"><div className="empty-icon"><Icon name="inbox" /></div><h3>No applications yet</h3><p>New personnel applications will appear here.</p></div>}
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
  const [form, setForm] = useState({ leave_type: 'E_L', start_date: '', end_date: '', flp_option: 'NIL' as LeaveRouteChoice, adflp_option: 'NIL' as LeaveRouteChoice, contact: '', reason: '' })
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
    const elDays = form.leave_type === 'E_L' ? spanDays : form.leave_type === 'E_L_CL' ? Math.max(0, spanDays - 5) : 0
    const clDays = form.leave_type === 'C_L' ? spanDays : form.leave_type === 'E_L_CL' ? Math.min(5, spanDays) : 0
    if (elDays > Math.max(0, balance.elLeft - pendingUsage.el) || clDays > Math.max(0, balance.clLeft - pendingUsage.cl)) { setError('This request exceeds your remaining balance after pending applications.'); return }
    if (leaves.some((item) => item.profile_id === profile.id && !['REJECTED', 'CANCELLED'].includes(item.status) && item.start_date <= form.end_date && item.end_date >= form.start_date)) { setError('You already have a pending or sanctioned application overlapping these dates.'); return }
    setBusy(true)
    const { data: submitted, error: submitError } = await supabase!.rpc('submit_leave', {
      p_type: form.leave_type, p_start: form.start_date, p_end: form.end_date, p_ticket: false,
      p_ticket_mode: null, p_ticket_from: null, p_ticket_to: null, p_contact: form.contact, p_reason: form.reason,
    })
    if (submitError) setError(submitError.message)
    else {
      const { error: routeError } = await supabase!.rpc('set_leave_route_choices', { p_application_id: submitted.id, p_flp_option: form.flp_option, p_adflp_option: form.adflp_option })
      if (routeError) setError(routeError.message)
      else { setForm({ ...form, start_date: '', end_date: '', reason: '' }); notify('Application submitted to the OC sanction desk.'); await onSubmitted() }
    }
    setBusy(false)
  }
  return <><SectionTitle eyebrow="PERSONNEL APPLICATION" title="Apply for leave" description="Your identity and leave balance come from your signed-in account." />
    <div className="form-layout"><form className="panel leave-form" onSubmit={submit}><div className="form-section-head"><div><b>Application details</b><span>Fields marked with * are required.</span></div><span className="form-step">01 <i>/ 02</i></span></div>
      <div className="identity-card"><div className="avatar">{profile.full_name.slice(0, 1)}</div><div className="identity-main"><b>{profile.full_name}</b><span>{profile.rank} · F/No {profile.fno} · {profile.platoon || 'Platoon not set'}</span></div><span className="locked-chip"><Icon name="shield" /> verified</span></div>
      <div className="form-row"><label>Leave type *<select value={form.leave_type} onChange={(e) => setForm({ ...form, leave_type: e.target.value })}>{Object.entries(leaveTypes).map(([value, label]) => <option key={value} value={value}>{value === 'E_L' ? `${label} · ${policy.el_quota} days` : value === 'C_L' ? `${label} · ${policy.cl_quota} days` : label}</option>)}</select></label><div className="days-preview"><span>REQUESTED DAYS</span><b>{spanDays || '—'} <small>{spanDays === 1 ? 'day' : 'days'}</small></b><span>Calculated from dates</span></div></div>
      <div className="form-row"><label>From date *<input required type="date" min={`${policy.leave_year}-01-01`} max={`${policy.leave_year}-12-31`} value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} /></label><label>To date *<input required type="date" min={form.start_date || `${policy.leave_year}-01-01`} max={`${policy.leave_year}-12-31`} value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} /></label></div>
      {form.leave_type === 'E_L_CL' && <div className="inline-note">The first five days count against C/L. Remaining days count against E/L.</div>}
      <div className="form-row"><label>Contact number<input type="tel" maxLength={40} value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} placeholder="Optional contact number" /></label><label>Reason for leave<textarea rows={2} maxLength={1000} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Add a brief reason (optional)" /></label></div>
      <div className="leave-route-choice-grid"><LeaveRouteChoices heading="FLP" name="signed-in-flp" value={form.flp_option} onChange={(flp_option) => setForm({ ...form, flp_option })} /><LeaveRouteChoices heading="ADFLP" name="signed-in-adflp" value={form.adflp_option} onChange={(adflp_option) => setForm({ ...form, adflp_option })} /></div>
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
  return <div className="panel application-list">{leaves.map((item) => <article className="application-row" key={item.id}><div className="leave-date-box"><b>{new Date(`${item.start_date}T00:00:00`).getDate()}</b><span>{new Date(`${item.start_date}T00:00:00`).toLocaleString('en', { month: 'short' })}</span></div><div className="application-main"><div className="application-title"><b>{leaveLabel(item.leave_type)}</b><span className={`status-pill ${item.status.toLowerCase()}`}>{item.status}</span></div><div className="application-detail">{applicationPeriodLabel(item.start_date, item.end_date)} · {item.days} {item.days === 1 ? 'day' : 'days'}{ownerView ? '' : ` · ${item.full_name} (${item.rank} / ${item.fno})`}</div><div className="application-detail">FLP: {leaveRouteChoices.find((choice) => choice.value === item.flp_option)?.label ?? 'NIL'} · ADFLP: {leaveRouteChoices.find((choice) => choice.value === item.adflp_option)?.label ?? 'NIL'}</div>{item.reason && <div className="application-reason">“{item.reason}”</div>}{item.remarks && <div className="admin-note"><b>OC remarks:</b> {item.remarks}</div>}</div>{ownerView && item.status === 'PENDING' && <button className="button danger-light" disabled={working === item.id} onClick={() => void cancel(item.id)}>{working === item.id ? 'Cancelling…' : 'Cancel'}</button>}</article>)}</div>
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
    {type === 'TICKET_CHANGE' && <><label>Application<select required value={payload.application_id ?? ''} onChange={(e) => setPayload({ ...payload, application_id: e.target.value })}><option value="">Choose application…</option>{leaves.filter((item) => ['PENDING', 'SANCTIONED'].includes(item.status)).map((item) => <option key={item.id} value={item.id}>{niceDate(item.start_date)} – {niceDate(item.end_date)}</option>)}</select></label><div className="form-row"><label>Mode of transport<select value="RAIL" disabled><option value="RAIL">Rail</option></select></label><label>From<input required value={payload.ticket_from ?? ''} onChange={(e) => setPayload({ ...payload, ticket_from: e.target.value })} /></label><label>To<input required value={payload.ticket_to ?? ''} onChange={(e) => setPayload({ ...payload, ticket_to: e.target.value })} /></label></div></>}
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

function SanctionDesk({ leaves, statusFilter, setStatusFilter, notify, onChanged }: { leaves: Leave[]; statusFilter: string; setStatusFilter: (value: string) => void; notify: (message: string) => void; onChanged: () => Promise<void> }) {
  const [remarks, setRemarks] = useState<Record<string, string>>({}); const [working, setWorking] = useState(''); const [error, setError] = useState('')
  const filtered = groupLeaveApplications(leaves).filter((group) => statusFilter === 'ALL' || group[0]?.status === statusFilter)
  const decide = async (group: Leave[], status: 'SANCTIONED' | 'REJECTED') => {
    const item = group[0]
    const groupKey = item.application_group_id ?? item.id
    setError('')
    setWorking(groupKey)
    const { error: decisionError } = item.application_group_id
      ? await supabase!.rpc('admin_set_leave_group_status', { p_application_group_id: item.application_group_id, p_status: status, p_remarks: remarks[groupKey] ?? '', p_emergency_override: false })
      : await supabase!.rpc('admin_set_leave_status', { p_id: item.id, p_status: status, p_remarks: remarks[groupKey] ?? '', p_emergency_override: false })
    if (decisionError) setError(decisionError.message)
    else { notify(`Application ${status.toLowerCase()}.`); setRemarks({ ...remarks, [groupKey]: '' }); await onChanged() }
    setWorking('')
  }
  return <><SectionTitle eyebrow="LEAVE MANAGEMENT" title="Applications" description="Review and choose which applications to approve or reject. Same-date requests from different personnel appear separately." right={<div className="select-inline"><span>STATUS</span><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="ALL">All applications</option><option value="PENDING">Waiting for review</option><option value="SANCTIONED">Approved</option><option value="REJECTED">Not approved</option></select></div>} />
    <ErrorText>{error}</ErrorText><div className="sanction-list">{filtered.length ? filtered.map((group) => { const item = group[0]; const groupKey = item.application_group_id ?? item.id; return <article className="panel sanction-card" key={groupKey}><div className="sanction-card-top"><div className="applicant"><div className="avatar pale">{item.full_name.slice(0, 1)}</div><div><b>{item.full_name}</b><span>{item.rank} · F/No {item.fno} · {item.platoon || 'Platoon not set'}</span></div></div><span className={`status-pill ${item.status.toLowerCase()}`}>{item.status}</span></div>
      <div className="sanction-summary"><div><span>APPLICATION</span><b>{group.length > 1 ? `${group.length} leave periods` : 'Leave request'}</b></div><div><span>COMBINED DAYS</span><b>{group.reduce((sum, period) => sum + period.days, 0)} days</b></div><div><span>SUBMITTED</span><b>{new Date(item.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</b></div></div>
      <div className="grouped-admin-periods">{group.map((period) => <div className="grouped-admin-period" key={period.id}><span>{leaveLabel(period.leave_type)}</span><b>{applicationPeriodLabel(period.start_date, period.end_date)}</b><small>{period.days} {period.days === 1 ? 'day' : 'days'}</small></div>)}</div>
      <div className="application-meta-grid route-choice-summary"><div><span>CONTACT NUMBER</span><b>{item.contact || 'Not provided'}</b></div></div>
      <div className="application-meta-grid route-choice-summary"><div><span>FLP</span><b>{leaveRouteChoices.find((choice) => choice.value === item.flp_option)?.label ?? 'NIL'}</b></div><div><span>ADFLP</span><b>{leaveRouteChoices.find((choice) => choice.value === item.adflp_option)?.label ?? 'NIL'}</b></div></div>
      {item.reason && <p className="reason-box"><b>Reason:</b> {item.reason}</p>}{item.remarks && <div className="admin-note"><b>Command message:</b> {item.remarks}</div>}
      {item.status === 'PENDING' && <><label className="remarks-label">OC remarks (optional)<textarea rows={2} maxLength={1000} value={remarks[groupKey] ?? ''} onChange={(e) => setRemarks({ ...remarks, [groupKey]: e.target.value })} placeholder="Add remarks for the full application" /></label><div className="sanction-actions"><button className="button danger-light" disabled={working === groupKey} onClick={() => void decide(group, 'REJECTED')}>Reject application</button><button className="button primary" disabled={working === groupKey} onClick={() => void decide(group, 'SANCTIONED')}>{working === groupKey ? 'Processing…' : 'Approve application'}<Icon name="arrow" /></button></div></>}</article> }) : <div className="empty-state"><div className="empty-icon"><Icon name="inbox" /></div><h3>No applications in this view</h3><p>Choose a different status filter.</p></div>}</div>
  </>
}

function RequestsInbox({ requests, notify, onChanged }: { requests: RequestRow[]; notify: (message: string) => void; onChanged: () => Promise<void> }) {
  const [remarks, setRemarks] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(''); const [error, setError] = useState('')
  const decide = async (item: RequestRow, status: 'APPROVED' | 'REJECTED' | 'REPLIED' | 'CLOSED') => {
    setBusy(item.id); setError('')
    if (status === 'APPROVED' && item.request_type === 'PASSWORD_RESET') {
      setError('Personnel no longer use login accounts. Close this legacy password request instead.')
      setBusy('')
      return
    }
    if (status === 'APPROVED' && item.request_type === 'ACCOUNT_ACCESS') {
      const user = { fno: String(item.payload.fno ?? ''), rank: String(item.payload.rank ?? ''), full_name: String(item.payload.full_name ?? ''), platoon: String(item.payload.platoon ?? '') }
      const { data, error: createError } = await supabase!.functions.invoke('coy-portal', { body: { op: 'create_user', user } })
      if (createError || data?.error) { setError(data?.error ?? createError?.message ?? 'Personnel record could not be created.'); setBusy(''); return }
    }
    const { error: rpcError } = await supabase!.rpc('admin_decide_request', { p_id: item.id, p_status: status, p_remarks: remarks[item.id] ?? '', p_reply: remarks[item.id] ?? '' })
    if (rpcError) setError(rpcError.message)
    else { notify(`Request ${status.toLowerCase()}.`); await onChanged() }
    setBusy('')
  }
  const ordered = [...requests].sort((a, b) => Number(['OPEN', 'REPLIED'].includes(b.status)) - Number(['OPEN', 'REPLIED'].includes(a.status)))
  return <><SectionTitle eyebrow="COMMAND INBOX" title="Requests inbox" description="Review personnel, leave, balance, ticket and general requests." right={<span className="pill warning">{requests.filter((item) => ['OPEN', 'REPLIED'].includes(item.status)).length} needs attention</span>} />
    <ErrorText>{error}</ErrorText><div className="inbox-list">{ordered.length ? ordered.map((item) => <article className="panel inbox-card" key={item.id}><div className="inbox-card-head"><div className="requester-avatar">{item.profile?.full_name?.slice(0, 1) ?? String(item.payload.full_name ?? '?').slice(0, 1)}</div><div><b>{item.profile?.full_name ?? String(item.payload.full_name ?? 'New account request')}</b><span>{item.profile ? `${item.profile.rank} · ${item.profile.fno}` : `F/No ${String(item.payload.fno ?? '')} · ${String(item.payload.rank ?? '')}`}</span></div><span className={`status-pill ${item.status.toLowerCase()}`}>{item.status}</span></div>
      <div className="inbox-type"><span>REQUEST</span><b>{requestLabel(item.request_type)}</b></div><p className="request-reason">{item.reason}</p><RequestPayload payload={item.payload} /><div className="request-date">Received {new Date(item.created_at).toLocaleString('en-IN')}</div>
      {item.admin_remarks && <div className="admin-note"><b>Previous reply:</b> {item.admin_remarks}</div>}{['OPEN', 'REPLIED'].includes(item.status) && <><label>Admin reply / decision notes<textarea rows={2} maxLength={2000} value={remarks[item.id] ?? ''} onChange={(e) => setRemarks({ ...remarks, [item.id]: e.target.value })} placeholder="Reply to the requester or add decision notes" /></label><div className="inbox-actions"><button className="button secondary" disabled={busy === item.id} onClick={() => void decide(item, 'REPLIED')}>Reply</button>{item.request_type !== 'GENERAL_QUERY' && item.request_type !== 'PASSWORD_RESET' && <button className="button primary" disabled={busy === item.id} onClick={() => void decide(item, 'APPROVED')}>Approve request</button>}<button className="button danger-light" disabled={busy === item.id} onClick={() => void decide(item, 'REJECTED')}>Reject</button><button className="button secondary" disabled={busy === item.id} onClick={() => void decide(item, 'CLOSED')}>Close</button></div></>}</article>) : <div className="empty-state"><div className="empty-icon"><Icon name="inbox" /></div><h3>Inbox is clear</h3><p>New requests will appear here.</p></div>}</div>
  </>
}

function RequestPayload({ payload }: { payload: Record<string, string | number | boolean> }) {
  const entries = Object.entries(payload).filter(([key, value]) => !['full_name', 'fno', 'rank', 'contact'].includes(key) && value !== '' && value !== false)
  return entries.length ? <div className="payload-list">{entries.map(([key, value]) => <div key={key}><span>{key.replaceAll('_', ' ')}</span><b>{String(value)}</b></div>)}</div> : null
}

type UserForm = { fno: string; rank: string; full_name: string; platoon: string }

function UserManagement({ profiles, leaves, policy, search, setSearch, defaults, setDefaults, notify, onChanged }: {
  profiles: Profile[]; leaves: Leave[]; policy: LeavePolicy; search: string; setSearch: (value: string) => void; defaults: UserForm; setDefaults: (value: UserForm) => void
  notify: (message: string) => void; onChanged: () => Promise<void>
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
        else { setDefaults({ ...defaults, fno: '', full_name: '', platoon: '' }); notify('Personnel record created.'); await onChanged() }
      } else setError(response.data?.error ?? response.error?.message ?? 'Could not create account.')
    } else { setDefaults({ ...defaults, fno: '', full_name: '', platoon: '' }); notify('Personnel record created.'); await onChanged() }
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
      const results = (data as { results: { fno: string; ok: boolean; error?: string }[] }).results
      const successful = results.filter((item) => item.ok)
      const failures = results.filter((item) => !item.ok)
      if (failures.length) setError(`${successful.length} personnel records created; ${failures.length} failed: ${failures.slice(0, 5).map((item) => `${item.fno}: ${item.error}`).join(' · ')}`)
      else notify(`${successful.length} personnel records created.`)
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
  return <><SectionTitle eyebrow="PERSONNEL DIRECTORY" title="User management" description="Create and maintain personnel accounts. The nominal roll is not shown here." right={<div className="user-export-actions"><button className="button secondary" onClick={() => exportUsers(profiles)}><Icon name="download" /> Export users</button><button className="button secondary" onClick={() => exportLeaveApplicationsExcel(leaves, 'SANCTIONED', notify)}><Icon name="download" /> Accepted applications</button><button className="button secondary" onClick={() => exportLeaveApplicationsExcel(leaves, 'REJECTED', notify)}><Icon name="download" /> Rejected applications</button><button className="button secondary" onClick={() => exportLeaveApplicationsExcel(leaves, 'PENDING', notify)}><Icon name="download" /> Waiting applications</button></div>} />
    <div className="rank-count-grid">{rankCounts.map(({ rank, count }) => <div key={rank}><span>{rank}</span><b>{count}<small> / {policy.posted_strength[rank]}</small></b><div className="rank-count-bar"><i style={{ width: `${policy.posted_strength[rank] ? Math.min(100, count / policy.posted_strength[rank] * 100) : 0}%` }} /></div></div>)}</div>
    <ErrorText>{error}</ErrorText><div className="user-management-grid"><form onSubmit={createUser} className="panel create-user-panel"><div className="eyebrow">PERSONNEL ROSTER</div><h3>Add personnel details</h3><p>Add or update the personnel roster. Personnel do not need a login account.</p><label>Force Number<input required value={defaults.fno} onChange={(e) => setDefaults({ ...defaults, fno: e.target.value.toUpperCase() })} /></label><label>Full name<input required value={defaults.full_name} onChange={(e) => setDefaults({ ...defaults, full_name: e.target.value })} /></label><div className="form-row"><label>Rank<select value={defaults.rank} onChange={(e) => setDefaults({ ...defaults, rank: e.target.value })}>{ranks.map((rank) => <option key={rank}>{rank}</option>)}</select></label><label>Platoon<input value={defaults.platoon} onChange={(e) => setDefaults({ ...defaults, platoon: e.target.value })} /></label></div><button className="button primary full" disabled={busy}>Add personnel record</button>
      <div className="csv-import"><div><b>Bulk import CSV</b><small>Required headers: F/No, Rank, Name, Platoon</small></div><label className="button secondary compact-button"><Icon name="download" /> Choose CSV<input type="file" accept=".csv,text/csv" hidden onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = '' }} /></label></div></form>
      <section className="panel directory-panel"><div className="directory-head"><div><div className="eyebrow">PERSONNEL DIRECTORY</div><h3>Personnel records <span>{profiles.length}</span></h3></div><div className="directory-controls"><div className="search-field"><Icon name="search" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find F/No, name, rank, platoon…" /></div><select aria-label="Filter by rank" value={rankFilter} onChange={(e) => setRankFilter(e.target.value)}><option value="ALL">All ranks</option>{ranks.map((rank) => <option key={rank}>{rank}</option>)}</select><select aria-label="Filter by status" value={userStatusFilter} onChange={(e) => setUserStatusFilter(e.target.value)}><option value="ALL">All statuses</option><option value="PENDING">Pending approval</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option><option value="LOCKED">Locked</option><option value="DELETED">Deleted</option></select></div></div>
        <div className="table-scroll"><table className="directory-table"><thead><tr><th>PERSONNEL</th><th>RANK / PLATOON</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>{filtered.map((person) => <tr key={person.id} className={person.deleted_at ? 'muted-row' : ''}><td><div className="person-cell"><div className="avatar pale">{person.full_name.slice(0, 1)}</div><div><b>{person.full_name}</b><span>F/No {person.fno}</span></div></div></td><td>{person.rank}<small className="cell-muted">{person.platoon || '—'}</small></td><td><span className={`status-pill ${person.status.toLowerCase()}`}>{person.deleted_at ? 'DELETED' : person.status}</span></td><td><div className="row-actions">{!person.deleted_at && <><button title="Edit user" onClick={() => openEdit(person)}>Edit</button>{person.status === 'LOCKED' && <button onClick={() => void unlock(person)}>Unlock</button>}<button onClick={() => void setUserStatus(person, person.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE')}>{person.status === 'ACTIVE' ? 'Disable' : person.status === 'PENDING' ? 'Approve' : 'Enable'}</button><button title="Soft-delete account" onClick={() => void softDelete(person)}>Remove</button></>}</div></td></tr>)}{filtered.length === 0 && <tr><td colSpan={4} className="table-empty">No personnel match this search.</td></tr>}</tbody></table></div>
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

function exportUsers(rows: Profile[]) {
  const content = ['F/No,Rank,Name,Platoon,Role,Status', ...rows.map((person) => [person.fno, person.rank, person.full_name, person.platoon, person.role, person.deleted_at ? 'DELETED' : person.status].map((cell) => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(','))].join('\r\n')
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = 'crpf-user-directory.csv'; link.click(); URL.revokeObjectURL(url)
}

function exportLeaveApplicationsExcel(rows: Leave[], status: 'SANCTIONED' | 'REJECTED' | 'PENDING', notify: (message: string) => void) {
  const filtered = rows.filter((item) => item.status === status)
  const statusLabel = status === 'SANCTIONED' ? 'accepted' : status === 'REJECTED' ? 'rejected' : 'waiting'
  if (!filtered.length) { notify(`No ${statusLabel} applications to export.`); return }
  const headers = ['Application group', 'Force No.', 'Name', 'Rank', 'Platoon', 'Leave type', 'Days', 'From', 'To', 'Status', 'FLP', 'ADFLP', 'Ticket', 'Outbound trains', 'Return ticket', 'Return date', 'Return trains', 'Reason', 'Remarks']
  const esc = (value: unknown) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;')
  const cell = (value: unknown, header = false) => `<Cell${header ? ' ss:StyleID="Header"' : ''}><Data ss:Type="String">${esc(value)}</Data></Cell>`
  const ordered = [...filtered].sort((a, b) => a.fno.localeCompare(b.fno) || a.start_date.localeCompare(b.start_date))
  const values = ordered.map((item) => [item.application_group_id ?? item.id, item.fno, item.full_name, item.rank, item.platoon, leaveLabel(item.leave_type), item.days, item.start_date, item.end_date, item.status, leaveRouteChoices.find((choice) => choice.value === item.flp_option)?.label ?? 'NIL', leaveRouteChoices.find((choice) => choice.value === item.adflp_option)?.label ?? 'NIL', item.govt_ticket ? `${item.ticket_mode ?? 'RAIL'}: ${item.ticket_from ?? ''} - ${item.ticket_to ?? ''}` : '', applicationTrainSummary(item, 'outbound'), item.return_ticket ? 'Yes' : 'No', item.return_ticket_date ?? '', applicationTrainSummary(item, 'return'), item.reason, item.remarks])
  const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Styles><Style ss:ID="Header"><Font ss:Bold="1"/><Interior ss:Color="#E7F1E8" ss:Pattern="Solid"/></Style></Styles><Worksheet ss:Name="${statusLabel[0].toUpperCase()}${statusLabel.slice(1)} applications"><Table><Row>${headers.map((value) => cell(value, true)).join('')}</Row>${values.map((row) => `<Row>${row.map((value) => cell(value)).join('')}</Row>`).join('')}</Table></Worksheet></Workbook>`
  const url = URL.createObjectURL(new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = `crpf-${statusLabel}-applications.xls`; link.click(); URL.revokeObjectURL(url)
}

function exportCsv(rows: Leave[], fileName: string) {
  const headers = ['F/No', 'Rank', 'Name', 'Platoon', 'Leave Type', 'From', 'To', 'Days', 'Status', 'FLP', 'ADFLP', 'Ticket', 'Outbound train options', 'Return ticket', 'Return date', 'Return train options', 'Reason', 'Remarks']
  const content = [headers.join(','), ...rows.map((item) => [item.fno, item.rank, item.full_name, item.platoon, leaveLabel(item.leave_type), item.start_date, item.end_date, item.days, item.status, leaveRouteChoices.find((choice) => choice.value === item.flp_option)?.label ?? 'NIL', leaveRouteChoices.find((choice) => choice.value === item.adflp_option)?.label ?? 'NIL', item.govt_ticket ? `${item.ticket_mode}:${item.ticket_from}-${item.ticket_to}` : '', applicationTrainSummary(item, 'outbound'), item.return_ticket ? 'Yes' : 'No', item.return_ticket_date, applicationTrainSummary(item, 'return'), item.reason, item.remarks].map((cell) => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(','))].join('\r\n')
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = fileName; link.click(); URL.revokeObjectURL(url)
}

export default App
