import { createClient } from 'npm:@supabase/supabase-js@2.120.1'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-bootstrap-token, x-client-info',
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

type UserInput = { fno: string; rank: string; full_name: string; platoon?: string; role?: 'USER' | 'ADMIN' }
type Actor = { id: string; fno: string; role: string; status: string }

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

function cleanFno(value: unknown) {
  return String(value ?? '').trim().toUpperCase()
}

function makeTempPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%'
  const bytes = crypto.getRandomValues(new Uint8Array(18))
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('')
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
  const role = input.role === 'ADMIN' ? 'ADMIN' : 'USER'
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

  const password = makeTempPassword()
  const email = `${fno.toLowerCase()}@coy.local`
  const { data: created, error: authError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { fno },
  })
  if (authError || !created.user) throw authError ?? new Error('Could not create the authentication account')
  const { error: profileError } = await admin.from('profiles').insert({
    id: created.user.id, fno, rank, full_name: fullName, platoon, role, status: 'ACTIVE', force_change_password: false,
  })
  if (profileError) {
    await admin.auth.admin.deleteUser(created.user.id)
    throw profileError
  }
  await log(actor, 'USER_CREATED', fno, null, { rank, full_name: fullName, platoon, role })
  return { fno, rank, full_name: fullName, role, temporary_password: password }
}

async function requireAdmin(req: Request) {
  const actor = await getActor(req)
  if (!actor || actor.role !== 'ADMIN') throw new Error('ADMIN_REQUIRED')
  return actor
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return response({ error: 'POST required' }, 405)
  try {
    const body = await req.json()
    const op = String(body.op ?? '')

    if (op === 'login') {
      const fno = cleanFno(body.fno)
      if (!/^[A-Z0-9/-]{1,24}$/.test(fno) || typeof body.password !== 'string') return response({ error: 'Enter a valid F/No and password' }, 400)
      const audience = body.audience === 'admin' ? 'admin' : 'user'
      const { data: profile } = await admin.from('profiles').select('id,email,status,failed_login_attempts').eq('fno', fno).maybeSingle()
      if (profile?.status === 'LOCKED' || (profile && profile.failed_login_attempts >= 5)) return response({ error: 'Account locked. Ask the admin to unlock it.' }, 423)
      const { data: authRecord } = profile ? await admin.auth.admin.getUserById(profile.id) : { data: null }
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
      if ((audience === 'admin' && activeProfile.role !== 'ADMIN') || (audience === 'user' && activeProfile.role !== 'USER')) {
        return response({ error: audience === 'admin' ? 'This account does not have administrator access.' : 'Administrator accounts must sign in at /admin/login.' }, 403)
      }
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

    if (op === 'complete_google_profile') {
      const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
      if (!token) return response({ error: 'Sign in with Google to continue.' }, 401)
      const { data: authData, error: authError } = await admin.auth.getUser(token)
      const user = authData.user
      const providers = (user?.app_metadata?.providers ?? []) as string[]
      if (authError || !user || (user.app_metadata?.provider !== 'google' && !providers.includes('google')) || !user.email_confirmed_at) {
        return response({ error: 'A confirmed Google account is required.' }, 403)
      }
      const { data: existingProfile, error: lookupError } = await admin.from('profiles').select('*').eq('id', user.id).maybeSingle()
      if (lookupError) throw lookupError
      if (existingProfile) {
        if (existingProfile.role !== 'USER') return response({ error: 'This account is not eligible for user registration.' }, 403)
        return response({ profile: existingProfile })
      }
      const details = body.profile ?? {}
      const fno = cleanFno(details.fno)
      const rank = String(details.rank ?? '').toUpperCase()
      const fullName = String(details.full_name ?? '').trim()
      const platoon = String(details.platoon ?? '').trim()
      if (!/^[A-Z0-9/-]{1,24}$/.test(fno) || !ranks.has(rank) || fullName.length < 2 || fullName.length > 120 || platoon.length > 40) {
        return response({ error: 'Enter a valid Force Number, rank, and full name.' }, 400)
      }
      const { data: duplicate } = await admin.from('profiles').select('id').eq('fno', fno).maybeSingle()
      if (duplicate) return response({ error: 'That Force Number already has an account. Contact the administrator.' }, 409)
      const { data: created, error: createError } = await admin.from('profiles').insert({
        id: user.id, fno, email: user.email, rank, full_name: fullName, platoon, role: 'USER', status: 'ACTIVE', force_change_password: false,
      }).select('*').single()
      if (createError) {
        if (createError.code === '23505') return response({ error: 'That Force Number already has an account. Contact the administrator.' }, 409)
        throw createError
      }
      await log({ id: user.id, fno, role: 'USER', status: 'ACTIVE' }, 'GOOGLE_USER_REGISTERED', fno, null, { rank, full_name: fullName })
      return response({ profile: created })
    }

    if (op === 'bootstrap_admin') {
      const supplied = req.headers.get('x-bootstrap-token')
      if (!supplied) return response({ error: 'First-admin bootstrap token is required.' }, 403)
      const fno = cleanFno(body.fno)
      const rank = String(body.rank ?? '').toUpperCase()
      const fullName = String(body.full_name ?? '').trim()
      if (!/^[A-Z0-9-]{1,24}$/.test(fno) || !ranks.has(rank) || fullName.length < 2 || typeof body.password !== 'string' || body.password.length < 12) return response({ error: 'Use a valid F/No, rank, name, and password of at least 12 characters.' }, 400)
      const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'ADMIN').eq('status', 'ACTIVE').is('deleted_at', null)
      if ((count ?? 0) > 0) return response({ error: 'An active admin already exists.' }, 409)
      const { data: created, error: authError } = await admin.auth.admin.createUser({ email: `${fno.toLowerCase()}@coy.local`, password: body.password, email_confirm: true, user_metadata: { fno } })
      if (authError || !created.user) throw authError ?? new Error('Could not create the first admin account')
      const { data: consumed, error: tokenError } = await admin.rpc('consume_bootstrap_token', { p_token: supplied })
      if (tokenError || !consumed) { await admin.auth.admin.deleteUser(created.user.id); return response({ error: 'Bootstrap token is invalid or has already been used.' }, 403) }
      const { error: profileError } = await admin.rpc('bootstrap_admin_profile', { p_uid: created.user.id, p_fno: fno, p_rank: rank, p_name: fullName, p_platoon: String(body.platoon ?? '') })
      if (profileError) { await admin.auth.admin.deleteUser(created.user.id); throw profileError }
      await log(null, 'FIRST_ADMIN_CREATED', fno, null, { rank, full_name: fullName })
      return response({ ok: true, message: 'First admin created. Sign in, then set a new password.' })
    }

    if (op === 'request_account') {
      const payload = {
        full_name: String(body.full_name ?? '').trim().slice(0, 120), fno: cleanFno(body.fno),
        rank: String(body.rank ?? '').toUpperCase(), platoon: String(body.platoon ?? '').trim().slice(0, 40), contact: String(body.contact ?? '').trim().slice(0, 40),
      }
      if (payload.full_name.length < 2 || !/^[A-Z0-9-]{1,24}$/.test(payload.fno) || !ranks.has(payload.rank) || !payload.contact) return response({ error: 'Complete the required fields.' }, 400)
      const { data: existingProfile } = await admin.from('profiles').select('id').eq('fno', payload.fno).maybeSingle()
      if (existingProfile) return response({ error: 'An account already exists for this F/No. Contact the command team.' }, 409)
      const { data: existingRequest } = await admin.from('requests').select('id').eq('request_type', 'ACCOUNT_ACCESS').eq('status', 'OPEN').filter('payload->>fno', 'eq', payload.fno).maybeSingle()
      if (existingRequest) return response({ error: 'An access request is already open for this F/No.' }, 409)
      const { error } = await admin.from('requests').insert({ request_type: 'ACCOUNT_ACCESS', profile_id: null, payload, reason: 'Account access request' })
      if (error) throw error
      await log(null, 'ACCOUNT_ACCESS_REQUESTED', payload.fno)
      return response({ ok: true })
    }

    if (op === 'complete_password_change') {
      const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
      if (!token || typeof body.password !== 'string' || body.password.length < 12) return response({ error: 'Use a password of at least 12 characters.' }, 400)
      const { data: authData, error: authError } = await admin.auth.getUser(token)
      if (authError || !authData.user) return response({ error: 'Sign in again to change your password.' }, 401)
      const userClient = createClient(projectUrl, publicKey, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { autoRefreshToken: false, persistSession: false } })
      const { error: passwordError } = await userClient.auth.updateUser({ password: body.password })
      if (passwordError) throw passwordError
      const { error: profileError } = await admin.from('profiles').update({ force_change_password: false, updated_at: new Date().toISOString() }).eq('id', authData.user.id)
      if (profileError) throw profileError
      const { data: profile } = await admin.from('profiles').select('id,fno,rank,full_name,platoon,role,status,force_change_password').eq('id', authData.user.id).single()
      await log({ id: profile.id, fno: profile.fno, role: profile.role, status: profile.status }, 'PASSWORD_CHANGED', profile.fno)
      return response({ ok: true, profile })
    }

    const actor = await requireAdmin(req)

    if (op === 'create_user') {
      const user = await createPersonnel(body.user, actor, Boolean(body.force_capacity))
      return response({ user })
    }
    if (op === 'import_users') {
      const { data: policy } = await admin.from('leave_policy').select('posted_strength').eq('id', true).single()
      const postedTotal = Object.values((policy?.posted_strength ?? {}) as Record<string, number>).reduce((sum, value) => sum + Number(value), 0)
      if (!Array.isArray(body.users) || body.users.length > postedTotal) return response({ error: `CSV must contain at most ${postedTotal} rows.` }, 400)
      const results: Array<{ fno: string; ok: boolean; temporary_password?: string; error?: string }> = []
      for (const input of body.users as UserInput[]) {
        try {
          const user = await createPersonnel(input, actor, Boolean(body.force_capacity))
          results.push({ fno: user.fno, ok: true, temporary_password: user.temporary_password })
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
      const role = body.role === 'ADMIN' ? 'ADMIN' : 'USER'
      const status = ['ACTIVE', 'INACTIVE', 'PENDING'].includes(body.status) ? body.status : before.status
      if (before.role === 'ADMIN' && before.status === 'ACTIVE' && (role !== 'ADMIN' || status !== 'ACTIVE')) {
        const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'ADMIN').eq('status', 'ACTIVE').is('deleted_at', null)
        if ((count ?? 0) <= 1) return response({ error: 'The last active admin cannot be demoted or deactivated.' }, 409)
      }
      const patch: Record<string, string> = { role, status, updated_at: new Date().toISOString() }
      if (body.soft_delete === true) { patch.status = 'INACTIVE'; patch.deleted_at = new Date().toISOString() }
      if (body.rank) patch.rank = String(body.rank).toUpperCase()
      if (body.full_name) patch.full_name = String(body.full_name).trim().slice(0, 120)
      if (body.platoon !== undefined) patch.platoon = String(body.platoon).trim().slice(0, 40)
      const { error } = await admin.from('profiles').update(patch).eq('id', id)
      if (error) throw error
      const action = body.soft_delete === true ? 'USER_SOFT_DELETED' : before.status === 'ACTIVE' && patch.status === 'INACTIVE' ? 'USER_DISABLED' : before.role !== role ? 'USER_ROLE_CHANGED' : 'USER_UPDATED'
      await log(actor, action, before.fno, before, patch)
      return response({ ok: true })
    }
    if (op === 'reset_password') {
      const id = String(body.id ?? '')
      const { data: profile, error: profileError } = await admin.from('profiles').select('id,fno,role,status').eq('id', id).single()
      if (profileError || !profile) throw new Error('User not found')
      const temporaryPassword = makeTempPassword()
      const { error } = await admin.auth.admin.updateUserById(id, { password: temporaryPassword })
      if (error) throw error
      await admin.from('profiles').update({ force_change_password: false, updated_at: new Date().toISOString() }).eq('id', id)
      await log(actor, 'PASSWORD_RESET', profile.fno)
      return response({ temporary_password: temporaryPassword, fno: profile.fno })
    }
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
    const message = error instanceof Error ? error.message : 'Request failed'
    if (message === 'ADMIN_REQUIRED') return response({ error: 'Administrator access required.' }, 403)
    const capacity = message.match(/^RANK_CAPACITY:(.+?):(\d+):(\d+)$/)
    if (capacity) return response({ error: 'Rank strength limit reached.', capacity: { rank: capacity[1], current: Number(capacity[2]), posted: Number(capacity[3]) } }, 409)
    console.error(message)
    return response({ error: message }, 400)
  }
})
