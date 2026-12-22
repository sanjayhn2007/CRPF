import { createClient } from 'npm:@supabase/supabase-js@2.120.1'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const projectUrl = Deno.env.get('SUPABASE_URL')!
const publishableKeys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}')
const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')
const publicKey = publishableKeys.default ?? Deno.env.get('SUPABASE_ANON_KEY')
const secretKey = secretKeys.default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
const admin = createClient(projectUrl, secretKey, { auth: { autoRefreshToken: false, persistSession: false } })
const publicClient = createClient(projectUrl, publicKey, { auth: { autoRefreshToken: false, persistSession: false } })
const ranks = new Set(['INSP', 'SI', 'ASI', 'HC', 'CT'])
const generalHolidayDates2027 = new Set([
  '2027-01-14', '2027-01-26', '2027-03-10', '2027-03-23', '2027-03-26', '2027-04-19', '2027-05-17', '2027-05-20',
  '2027-06-16', '2027-08-15', '2027-10-02', '2027-10-08', '2027-10-09', '2027-10-29', '2027-11-14', '2027-12-25',
])
const restrictedHolidayDates2027 = new Set([
  '2027-01-01', '2027-01-15', '2027-02-11', '2027-02-19', '2027-02-20', '2027-03-02', '2027-03-05', '2027-03-06',
  '2027-03-22', '2027-03-28', '2027-04-07', '2027-04-14', '2027-04-15', '2027-05-09', '2027-07-05', '2027-08-15',
  '2027-08-17', '2027-09-04', '2027-09-12', '2027-10-06', '2027-10-07', '2027-10-15', '2027-10-18', '2027-10-28',
  '2027-10-30', '2027-10-31', '2027-11-04', '2027-11-24', '2027-12-12', '2027-12-24',
])
const daysFor = (start: string, end: string) => {
  const first = Date.parse(`${start}T00:00:00Z`); const last = Date.parse(`${end}T00:00:00Z`)
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return 0
  let count = 0
  for (let stamp = first; stamp <= last; stamp += 86_400_000) {
    const date = new Date(stamp).toISOString().slice(0, 10)
    if (new Date(stamp).getUTCDay() !== 0 && !generalHolidayDates2027.has(date)) count += 1
  }
  return count
}

type UserInput = { fno: string; rank: string; full_name: string; platoon?: string }
type RailTrainInput = { from: string; to: string; train_number: string; train_name: string; coach: string; serial: string; journey_date: string }
type Actor = { id: string; fno: string; role: string; status: string }

function normalizeRailTrains(value: unknown, fallbackDate = ''): RailTrainInput[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) return null
  const trains = value.map((item) => ({
    from: String(item?.from ?? '').trim(), to: String(item?.to ?? '').trim(),
    train_number: String(item?.train_number ?? '').trim(), train_name: String(item?.train_name ?? '').trim(),
    coach: String(item?.coach ?? '').trim(), serial: String(item?.serial ?? '').trim(), journey_date: String(item?.journey_date || fallbackDate).trim(),
  }))
  return trains.every((train) => train.from.length > 0 && train.from.length <= 100 && train.to.length > 0 && train.to.length <= 100
    && train.train_number.length > 0 && train.train_number.length <= 20 && train.train_name.length > 0 && train.train_name.length <= 100
    && ['1AC', '2AC', '3AC'].includes(train.coach) && train.serial.length <= 50
    && /^\d{4}-\d{2}-\d{2}$/.test(train.journey_date) && Number.isFinite(Date.parse(`${train.journey_date}T00:00:00Z`))) ? trains : null
}

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

function cleanFno(value: unknown) {
  return String(value ?? '').trim().toUpperCase()
}

function errorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object' && 'message' in error) {
    const message = String((error as { message?: unknown }).message ?? '')
    if (message) return message
  }
  return 'Request failed'
}


async function getActor(req: Request): Promise<Actor | null> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token) return null
  const { data: authData, error: authError } = await admin.auth.getUser(token)
  if (authError || !authData.user) return null
  const { data: profile } = await admin.from('profiles').select('id,fno,role,status,force_change_password,deleted_at').eq('id', authData.user.id).maybeSingle()
  if (!profile || profile.status !== 'ACTIVE' || profile.deleted_at) return null
  return { id: profile.id, fno: profile.fno, role: profile.role, status: profile.status }
}

async function log(actor: Actor | null, action: string, target = '', before: unknown = null, after: unknown = null, metadata: unknown = {}) {
  const { error } = await admin.from('audit_log').insert({ actor: actor?.id ?? null, actor_fno: actor?.fno ?? null, action, target, before_data: before, after_data: after, metadata })
  if (error) console.error('Audit write failed', error.message)
}

async function countRank(rank: string) {
  const { count, error } = await admin.from('profiles').select('id', { count: 'exact', head: true }).eq('rank', rank).neq('status', 'INACTIVE').is('deleted_at', null)
  if (error) throw error
  return count ?? 0
}

async function createPersonnel(input: UserInput, actor: Actor, forceCapacity = false) {
  const fno = cleanFno(input.fno)
  const rank = String(input.rank ?? '').toUpperCase()
  const fullName = String(input.full_name ?? '').trim()
  const platoon = String(input.platoon ?? '').trim()
  // Personnel are roster records only. Admin roles are provisioned in Supabase.
  const role = 'USER'
  if (!/^[A-Z0-9-]{1,24}$/.test(fno) || !ranks.has(rank) || fullName.length < 2 || fullName.length > 120 || platoon.length > 40) {
    throw new Error(`Invalid user details for ${fno || 'unknown F/No'}`)
  }
  const { data: existing } = await admin.from('profiles').select('id').eq('fno', fno).maybeSingle()
  if (existing) throw new Error(`${fno} already exists`)
  const { data: policy, error: policyError } = await admin.from('leave_policy').select('posted_strength').eq('id', true).single()
  if (policyError || !policy) throw policyError ?? new Error('Coy policy is not available')
  const posted = Number((policy.posted_strength as Record<string, number>)[rank])
  const current = await countRank(rank)
  if (current >= posted && !forceCapacity) throw new Error(`RANK_CAPACITY:${rank}:${current}:${posted}`)

  const id = crypto.randomUUID()
  const { data: created, error: profileError } = await admin.from('profiles').insert({
    id, fno, rank, full_name: fullName, platoon, role, status: 'ACTIVE', force_change_password: false,
  }).select('id,fno,rank,full_name,platoon,role,status').single()
  if (profileError) throw profileError
  await log(actor, 'USER_CREATED', fno, null, { rank, full_name: fullName, platoon, role })
  return created
}

async function requireAdmin(req: Request) {
  const actor = await getActor(req)
  if (!actor || actor.role !== 'ADMIN') throw new Error('ADMIN_REQUIRED')
  return actor
}

async function loadAllApplications() {
  const rows: Record<string, unknown>[] = []
  const pageSize = 1000
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await admin.from('leave_applications').select('*')
      .order('created_at', { ascending: false }).order('id', { ascending: true }).range(offset, offset + pageSize - 1)
    if (error) throw new Error(`Could not load leave applications: ${error.message}`)
    rows.push(...(data ?? []))
    if ((data?.length ?? 0) < pageSize) return rows
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return response({ error: 'POST required' }, 405)
  try {
    const body = await req.json()
    const op = String(body.op ?? '')

    if (op === 'public_policy') {
      const { data, error } = await admin.from('leave_policy').select('leave_year,el_quota,cl_quota').eq('id', true).single()
      if (error || !data) throw error ?? new Error('Leave policy is not configured')
      return response({ policy: { ...data, cl_quota: 15 } })
    }

    if (op === 'guest_leave_status') {
      const fno = String(body.fno ?? '').trim().toUpperCase()
      if (!/^[A-Z0-9/-]{1,24}$/.test(fno)) return response({ error: 'Enter a valid Force Number.' }, 400)
      const { data, error } = await admin.from('leave_applications')
        .select('id,status,remarks,start_date,end_date,leave_type,onward_ticket_date,return_ticket_date')
        .ilike('fno', fno).order('created_at', { ascending: false }).limit(120)
      if (error) throw error
      return response({ applications: data ?? [] })
    }

    if (op === 'submit_guest_leave_batch') {
      const input = body.application ?? {}
      const periods = input.periods
      if (!Array.isArray(periods) || !periods.length || periods.length > 120) return response({ error: 'Add at least one leave date period.' }, 400)
      const validPeriods = periods.map((period: Record<string, unknown>) => ({
        leave_type: String(period?.leave_type ?? ''), start_date: String(period?.start_date ?? ''), end_date: String(period?.end_date ?? ''),
      }))
      if (validPeriods.some((period) => !['E_L', 'C_L', 'R_H'].includes(period.leave_type) || !daysFor(period.start_date, period.end_date) && period.leave_type !== 'R_H')) {
        return response({ error: 'Choose valid E/L, C/L or R/H dates.' }, 400)
      }
      if (validPeriods.some((period) => period.leave_type === 'R_H' && (period.start_date !== period.end_date || !restrictedHolidayDates2027.has(period.start_date)))) return response({ error: 'Choose dates from the 2027 R/H list.' }, 400)
      if (validPeriods.filter((period) => period.leave_type === 'R_H').length > 2) return response({ error: 'Each person may select up to two R/H dates per year.' }, 400)
      const rhDates = validPeriods.filter((period) => period.leave_type === 'R_H').map((period) => period.start_date)
      if (validPeriods.some((period) => period.leave_type !== 'R_H' && rhDates.some((date) => date >= period.start_date && date <= period.end_date))) return response({ error: 'An R/H date cannot overlap an E/L or C/L period.' }, 400)
      const firstLeaveDate = validPeriods.map((period) => period.start_date).sort()[0] ?? ''
      const lastLeaveDate = validPeriods.map((period) => period.end_date).sort().at(-1) ?? ''
      const validTicketDirections = new Set(['DUTY_TO_HOME', 'HOME_TO_DUTY', 'BOTH'])
      if (input.govt_ticket && (!validTicketDirections.has(String(input.flp_direction ?? '')) || !validTicketDirections.has(String(input.adflp_direction ?? '')))) return response({ error: 'Choose FLP and ADFLP journey directions.' }, 400)
      const outboundTrains = input.govt_ticket ? normalizeRailTrains(input.ticket_trains, firstLeaveDate) : []
      if (input.govt_ticket && (!outboundTrains || input.ticket_mode !== 'RAIL')) return response({ error: 'Add complete rail train options.' }, 400)
      const returnTrains = input.return_ticket ? normalizeRailTrains(input.return_trains, lastLeaveDate) : []
      if (input.govt_ticket && !outboundTrains) return response({ error: 'Choose a journey date and complete every outbound train option.' }, 400)
      if (input.return_ticket && (!input.govt_ticket || !returnTrains)) return response({ error: 'Choose a journey date and complete every return train option.' }, 400)
      const totals = validPeriods.reduce((sum, period) => {
        const days = daysFor(period.start_date, period.end_date)
        if (period.leave_type === 'E_L') sum.el += days
        else if (period.leave_type === 'C_L') sum.cl += days
        return sum
      }, { el: 0, cl: 0 })
      const { data: policy, error: policyError } = await admin.from('leave_policy').select('leave_year,el_quota,cl_quota').eq('id', true).single()
      if (policyError || !policy) throw policyError ?? new Error('Leave policy is not configured')
      const clQuota = Math.min(Number(policy.cl_quota) || 15, 15)
      if (totals.el > policy.el_quota || totals.cl > clQuota) return response({ error: `Selected periods exceed the annual balance. E/L: ${totals.el}/${policy.el_quota}, C/L: ${totals.cl}/${clQuota}.` }, 400)
      const { data: applicationIds, error } = await admin.rpc('submit_guest_leave_batch', {
        p_fno: input.fno, p_rank: input.rank, p_full_name: input.full_name, p_platoon: input.platoon,
        p_contact: input.contact, p_reason: input.reason ?? '', p_periods: validPeriods,
        p_ticket: Boolean(input.govt_ticket), p_ticket_trains: outboundTrains, p_onward_ticket_date: outboundTrains?.[0]?.journey_date ?? null,
        p_return_ticket: Boolean(input.return_ticket), p_return_ticket_date: returnTrains?.[0]?.journey_date ?? null,
        p_return_trains: returnTrains,
      })
      if (error) throw error
      if (input.govt_ticket && Array.isArray(applicationIds) && applicationIds.length) {
        const { error: directionError } = await admin.from('leave_applications').update({
          flp_direction: input.flp_direction, adflp_direction: input.adflp_direction,
        }).in('id', applicationIds)
        if (directionError) throw directionError
      }
      await log(null, 'GUEST_LEAVE_BATCH_SUBMITTED', String(input.fno ?? '').toUpperCase(), null, { application_ids: applicationIds, periods: validPeriods.length })
      return response({ application_ids: applicationIds })
    }

    if (op === 'submit_guest_leave') {
      const input = body.application ?? {}
      if (!['E_L', 'C_L'].includes(String(input.leave_type ?? ''))) {
        return response({ error: 'Choose Earned Leave (E/L) or Casual Leave (C/L).' }, 400)
      }
      if (Boolean(input.govt_ticket) && input.ticket_mode !== 'RAIL') {
        return response({ error: 'Government ticket transport is limited to Rail.' }, 400)
      }
      const outboundTrains = input.govt_ticket ? normalizeRailTrains(input.ticket_trains, String(input.start_date ?? '')) : []
      if (input.govt_ticket && !outboundTrains) return response({ error: 'Add at least one complete rail route, train number, train name and coach option.' }, 400)
      const returnTrains = input.return_ticket ? normalizeRailTrains(input.return_trains, String(input.end_date ?? '')) : []
      if (input.govt_ticket && !outboundTrains) return response({ error: 'Choose a journey date and complete every outbound train option.' }, 400)
      if (input.return_ticket && (!input.govt_ticket || !returnTrains)) {
        return response({ error: 'Choose a journey date and complete every return train option.' }, 400)
      }
      const { data: policy, error: policyError } = await admin.from('leave_policy').select('el_quota,cl_quota').eq('id', true).single()
      if (policyError || !policy) throw policyError ?? new Error('Leave policy is not configured')
      const requestedDays = daysFor(String(input.start_date ?? ''), String(input.end_date ?? ''))
      const clQuota = Math.min(Number(policy.cl_quota) || 15, 15)
      if (!requestedDays || (input.leave_type === 'C_L' && requestedDays > clQuota) || (input.leave_type === 'E_L' && requestedDays > policy.el_quota)) {
        return response({ error: `Requested dates exceed the annual balance. E/L: ${policy.el_quota}, C/L: ${clQuota}.` }, 400)
      }
      const { data: applicationId, error } = await admin.rpc('submit_guest_leave_with_trains', {
        p_fno: input.fno, p_rank: input.rank, p_full_name: input.full_name, p_platoon: input.platoon,
        p_leave_type: input.leave_type, p_start: input.start_date, p_end: input.end_date,
        p_contact: input.contact, p_reason: input.reason ?? '', p_ticket: Boolean(input.govt_ticket),
        p_ticket_trains: outboundTrains, p_onward_ticket_date: outboundTrains?.[0]?.journey_date ?? null, p_return_ticket: Boolean(input.return_ticket),
        p_return_ticket_date: returnTrains?.[0]?.journey_date ?? null, p_return_trains: returnTrains,
      })
      if (error) throw error
      await log(null, 'GUEST_LEAVE_SUBMITTED', String(input.fno ?? '').toUpperCase(), null, { application_id: applicationId })
      return response({ application_id: applicationId })
    }

    if (op === 'login') {
      const fno = cleanFno(body.fno)
      if (!/^[A-Z0-9/-]{1,24}$/.test(fno) || typeof body.password !== 'string') return response({ error: 'Enter a valid F/No and password' }, 400)
      const audience = body.audience === 'admin' ? 'admin' : 'user'
      if (audience !== 'admin') return response({ error: 'Personnel use the leave application form. Only administrators sign in.' }, 403)
      const { data: profile } = await admin.from('profiles').select('id,email,role,status,failed_login_attempts').eq('fno', fno).maybeSingle()
      if (profile?.status === 'LOCKED' || (profile && profile.failed_login_attempts >= 5)) return response({ error: 'Account locked. Ask the admin to unlock it.' }, 423)
      if (profile?.role !== 'ADMIN' || profile.status !== 'ACTIVE') return response({ error: 'Only active administrators can sign in here.' }, 403)
      const { data: authRecord } = await admin.auth.admin.getUserById(profile.id)
      const loginEmail = profile?.email ?? authRecord?.user?.email ?? `${fno.toLowerCase()}@coy.local`
      const { data, error } = await publicClient.auth.signInWithPassword({ email: loginEmail, password: body.password })
      if (error || !data.session || !data.user) {
        if (profile && authRecord?.user && !authRecord.user.email_confirmed_at) {
          return response({ error: 'Confirm your email from the message we sent before signing in.' }, 403)
        }
        await admin.rpc('record_failed_login', { p_fno: fno, p_locked: (profile?.failed_login_attempts ?? 0) >= 4 })
        return response({ error: 'F/No or password is incorrect' }, 401)
      }
      const { data: activeProfile } = await admin.from('profiles').select('id,fno,rank,full_name,platoon,role,status,force_change_password,deleted_at').eq('id', data.user.id).maybeSingle()
      if (!activeProfile || activeProfile.status !== 'ACTIVE' || activeProfile.deleted_at) {
        await publicClient.auth.signOut()
        if (activeProfile?.status === 'PENDING') return response({ error: 'Email confirmed. Your account is waiting for Coy admin approval.' }, 403)
        return response({ error: 'This account is inactive. Contact the admin.' }, 403)
      }
      if (activeProfile.role !== 'ADMIN') return response({ error: 'Only active administrators can sign in here.' }, 403)
      await admin.rpc('record_successful_login', { p_uid: data.user.id })
      return response({ session: data.session, profile: activeProfile })
    }

    if (op === 'personnel_directory') {
      const actor = await getActor(req)
      if (!actor) return response({ error: 'Sign in with an active personnel account to view the directory.' }, 401)
      const { data: personnel, error: directoryError } = await admin.from('profiles')
        .select('id,fno,rank,full_name,platoon')
        .eq('role', 'USER').eq('status', 'ACTIVE').is('deleted_at', null)
        .order('rank').order('fno').limit(250)
      if (directoryError) throw directoryError
      return response({ personnel: personnel ?? [] })
    }

    if (op === 'complete_google_profile') return response({ error: 'Personnel accounts are disabled. Submit a leave application without signing in.' }, 410)

    const actor = await requireAdmin(req)

    if (op === 'admin_data') {
      const [policyRes, leaves, requestsRes, profilesRes, auditRes] = await Promise.all([
        admin.from('leave_policy').select('*').eq('id', true).single(),
        loadAllApplications(),
        admin.from('requests').select('*').order('created_at', { ascending: false }).limit(1000),
        admin.from('profiles').select('*').order('rank').order('fno').limit(1000),
        admin.from('audit_log').select('*').order('at', { ascending: false }).limit(1000),
      ])
      const failed = [
        policyRes.error && `leave policy: ${policyRes.error.message}`,
        requestsRes.error && `support requests: ${requestsRes.error.message}`,
        profilesRes.error && `personnel records: ${profilesRes.error.message}`,
        auditRes.error && `audit history: ${auditRes.error.message}`,
      ].filter(Boolean)
      if (failed.length) throw new Error(`Could not load ${failed.join('; ')}`)
      const profileById = new Map((profilesRes.data ?? []).map((item) => [item.id, item]))
      const requests = (requestsRes.data ?? []).map((item) => ({
        ...item,
        profile: item.profile_id ? ((profileById.get(item.profile_id) as { fno: string; full_name: string; rank: string } | undefined) ?? null) : null,
      }))
      return response({
        policy: { ...policyRes.data, cl_quota: 15 },
        leaves,
        requests,
        profiles: profilesRes.data ?? [],
        audit: auditRes.data ?? [],
      })
    }

    if (op === 'create_user') {
      const user = await createPersonnel(body.user, actor, Boolean(body.force_capacity))
      return response({ user })
    }
    if (op === 'import_users') {
      const { data: policy } = await admin.from('leave_policy').select('posted_strength').eq('id', true).single()
      const postedTotal = Object.values((policy?.posted_strength ?? {}) as Record<string, number>).reduce((sum, value) => sum + Number(value), 0)
      if (!Array.isArray(body.users) || body.users.length > postedTotal) return response({ error: `CSV must contain at most ${postedTotal} rows.` }, 400)
      const results: Array<{ fno: string; ok: boolean; error?: string }> = []
      for (const input of body.users as UserInput[]) {
        try {
          const user = await createPersonnel(input, actor, Boolean(body.force_capacity))
          results.push({ fno: user.fno, ok: true })
        } catch (error) {
          results.push({ fno: cleanFno(input?.fno), ok: false, error: error instanceof Error ? error.message : 'Import failed' })
        }
      }
      return response({ results })
    }
    if (op === 'update_user') {
      const id = String(body.id ?? '')
      const { data: before, error: lookupError } = await admin.from('profiles').select('id,fno,rank,full_name,platoon,role,status,deleted_at').eq('id', id).single()
      if (lookupError || !before) throw new Error('User not found')
      if (body.role !== undefined && body.role !== before.role) {
        return response({ error: 'Administrator roles can only be approved in the Supabase Dashboard.' }, 403)
      }
      const role = before.role
      const status = ['ACTIVE', 'INACTIVE', 'PENDING'].includes(body.status) ? body.status : before.status
      if (before.role === 'ADMIN' && before.status === 'ACTIVE' && (role !== 'ADMIN' || status !== 'ACTIVE')) {
        const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'ADMIN').eq('status', 'ACTIVE').is('deleted_at', null)
        if ((count ?? 0) <= 1) return response({ error: 'The last active admin cannot be demoted or deactivated.' }, 409)
      }
      const patch: Record<string, string> = { status, updated_at: new Date().toISOString() }
      if (body.soft_delete === true) { patch.status = 'INACTIVE'; patch.deleted_at = new Date().toISOString() }
      if (body.rank) patch.rank = String(body.rank).toUpperCase()
      if (body.full_name) patch.full_name = String(body.full_name).trim().slice(0, 120)
      if (body.platoon !== undefined) patch.platoon = String(body.platoon).trim().slice(0, 40)
      const { error } = await admin.from('profiles').update(patch).eq('id', id)
      if (error) throw error
      const action = body.soft_delete === true ? 'USER_SOFT_DELETED' : before.status === 'ACTIVE' && patch.status === 'INACTIVE' ? 'USER_DISABLED' : 'USER_UPDATED'
      await log(actor, action, before.fno, before, patch)
      return response({ ok: true })
    }
    if (op === 'reset_password') return response({ error: 'Personnel accounts do not use passwords.' }, 410)
    if (op === 'unlock_user') {
      const id = String(body.id ?? '')
      const { data: before, error: lookupError } = await admin.from('profiles').select('id,fno,status').eq('id', id).single()
      if (lookupError || !before) throw new Error('User not found')
      const { error } = await admin.from('profiles').update({ status: 'ACTIVE', failed_login_attempts: 0, locked_at: null, updated_at: new Date().toISOString() }).eq('id', id)
      if (error) throw error
      await log(actor, 'ACCOUNT_UNLOCKED', before.fno, before, { status: 'ACTIVE' })
      return response({ ok: true })
    }
    return response({ error: 'Unknown operation' }, 400)
  } catch (error) {
    const message = errorMessage(error)
    if (message === 'ADMIN_REQUIRED') return response({ error: 'Administrator access required.' }, 403)
    const capacity = message.match(/^RANK_CAPACITY:(.+?):(\d+):(\d+)$/)
    if (capacity) return response({ error: 'Rank strength limit reached.', capacity: { rank: capacity[1], current: Number(capacity[2]), posted: Number(capacity[3]) } }, 409)
    console.error(message)
    return response({ error: message }, 400)
  }
})
