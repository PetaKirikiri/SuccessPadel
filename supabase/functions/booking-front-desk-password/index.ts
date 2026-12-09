import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'

import { bookingAccessReport } from './report.mjs'

const assignableRoles = ['front_desk', 'accountant', 'partner']
const sharedEmail = 'booking-front-desk@successpadel.local'
const validPassword = (password: unknown): password is string =>
  typeof password === 'string' && password.length >= 12 &&
  new TextEncoder().encode(password).length <= 72 && password.trim() === password
const sessionOptions = { auth: { persistSession: false, autoRefreshToken: false } }

Deno.serve(async (request) => {
  const send = (status: number, payload: Record<string, unknown>) =>
    Response.json(payload, { status, headers: { 'Cache-Control': 'no-store' } })
  if (request.method !== 'POST') return send(405, { error: 'Method unavailable.' })

  const token = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') ?? '')?.[1]
  if (!token) return send(401, { error: 'Sign in to continue.' })

  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      ...sessionOptions,
      global: { headers: { Authorization: `Bearer ${token}` } },
    })
    const { data: { user }, error } = await caller.auth.getUser(token)
    if (error || !user) return send(401, { error: 'Sign in again.' })

    const { data: access } = await caller.from('booking_staff_access').select('role,invited_role')
      .eq('user_id', user.id).maybeSingle()
    const body = await request.json().catch(() => null)
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, sessionOptions)
    if (body?.action === 'accept-invite') {
      if (access?.role !== 'pending' || !assignableRoles.includes(access.invited_role) || !user.invited_at || !user.email_confirmed_at) {
        return send(403, {error:'This staff invitation has expired or already been used.'})
      }
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!name || name.length > 60) return send(400, {error:'Enter your name.'})
      if (!validPassword(body.password) || body.password !== body.confirmation) {
        return send(400, {error:'Enter matching passwords of 12–72 characters.'})
      }
      const {error: saveError} = await admin.auth.admin.updateUserById(user.id, {
        password: body.password,
        app_metadata: {booking_staff_invite:'accepted',booking_display_name:name},
      })
      if (saveError?.code === 'weak_password') return send(400, {error:'Choose a stronger password.'})
      if (saveError) throw saveError
      const {data: activated, error: activationError} = await admin.from('booking_staff_access')
        .update({role:access.invited_role, invited_role:null}).eq('user_id', user.id)
        .eq('role', 'pending').eq('invited_role', access.invited_role).select('user_id').maybeSingle()
      if (activationError) throw activationError
      if (!activated) return send(409, {error:'Access changed. Open the invitation again.'})
      return send(200, {email:user.email})
    }
    if (body?.action === 'report' && ['accountant', 'partner'].includes(access?.role)) {
      const {from, to} = body
      if (typeof from !== 'string' || typeof to !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) ||
          !Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to)) ||
          from > to || Date.parse(to) - Date.parse(from) > 366 * 86400000) {
        return send(400, {error:'Choose a date range of up to one year.'})
      }
      const [calendar, roster] = await Promise.all([
        admin.from('booking_calendar_records').select('records').eq('id', 1).single(),
        admin.from('booking_member_roster').select('members').eq('id', 1).single(),
      ])
      if (calendar.error || roster.error) throw calendar.error ?? roster.error
      return send(200, bookingAccessReport(calendar.data.records, access.role, from, to, roster.data.members))
    }
    if (access?.role !== 'owner') return send(403, { error: 'Admin access required.' })

    const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    const { data: google } = await caller.rpc('booking_has_google_session')
    if (claims.aal !== 'aal2' && google !== true) {
      return send(403, { error: 'Verify your admin sign-in.' })
    }

    const { data: accessRows, error: accessError } = await admin.from('booking_staff_access')
      .select('user_id,role,invited_role')
    if (accessError) throw accessError
    const accounts = await Promise.all(accessRows.map(async ({user_id, role, invited_role}) => {
      const {data, error} = await admin.auth.admin.getUserById(user_id)
      if (error || !data.user) throw new Error('Account unavailable')
      return {user: data.user, role, invitedRole: invited_role}
    }))
    const shared = accounts.find(({user}) => user.email === sharedEmail)
    if (body?.action === 'list') {
      return send(200, {accounts: accounts.map(({user, role, invitedRole}) => ({
        id: user.id,
        role: invitedRole ?? role,
        name: user.email === sharedEmail ? 'SuccessPadel' : role === 'owner'
          ? user.email === 'successpadelsamui@gmail.com' ? 'Kett' : 'Peta'
          : user.app_metadata.booking_display_name ?? user.app_metadata.booking_staff_username ?? 'Staff',
        username: user.email === sharedEmail ? 'SuccessPadel' :
          user.app_metadata.booking_staff_username ?? user.app_metadata.booking_username ??
          (role === 'owner' && user.email !== 'successpadelsamui@gmail.com' ? 'Peta' : null),
        shared: user.email === sharedEmail,
        email: role === 'pending' || user.app_metadata.booking_staff_invite === 'accepted' ? user.email : null,
        pending: role === 'pending',
      }))})
    }

    if (['invite', 'resend', 'change-role', 'revoke'].includes(body?.action)) {
      const target = accounts.find(({user, role}) => user.id === body.id &&
        role !== 'owner' && user.email !== sharedEmail)
      const roles = body?.action === 'invite' || body?.action === 'change-role'
      if (roles && !assignableRoles.includes(body.role)) return send(400, {error:'Choose an access role.'})
      if (body.action !== 'invite' && !target) return send(404, {error:'Staff account unavailable.'})
      if (body.action === 'revoke') {
        const {error} = await admin.from('booking_staff_access').delete().eq('user_id', target!.user.id).neq('role', 'owner')
        if (error) throw error
        return send(200, {})
      }
      if (body.action === 'change-role') {
        if (!target!.invitedRole && target!.user.app_metadata.booking_staff_invite !== 'accepted') {
          return send(400, {error:'Email-based sign-in is required to change this role.'})
        }
        const update = target!.role === 'pending' ? {invited_role:body.role} : {role:body.role}
        const {data, error} = await admin.from('booking_staff_access').update(update)
          .eq('user_id', target!.user.id).eq('role', target!.role).select('user_id').maybeSingle()
        if (error) throw error
        return data ? send(200, {}) : send(409, {error:'Access changed. Reload the accounts.'})
      }
      if (body.action === 'resend' && target!.role !== 'pending') {
        return send(400, {error:'Only pending invitations can be resent.'})
      }
      const email = target?.user.email ?? (typeof body.email === 'string' ? body.email.trim().toLowerCase() : '')
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.endsWith('.local')) {
        return send(400, {error:'Enter a valid email address.'})
      }
      if (!target && accounts.some(({user}) => user.email?.toLowerCase() === email)) {
        return send(409, {error:'This email already has booking access.'})
      }
      if (target?.user.email_confirmed_at) {
        const {error} = await caller.auth.signInWithOtp({
          email, options:{shouldCreateUser:false, emailRedirectTo:'https://successpadel.app/booking/?staff=1&invite=1'},
        })
        if (error) throw error
        return send(201, {})
      }
      const {data, error: inviteError} = await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo:'https://successpadel.app/booking/?staff=1',
      })
      if (inviteError?.code === 'email_exists' || inviteError?.code === 'user_already_exists') {
        return send(409, {error:'An account already uses this email.'})
      }
      if (inviteError || !data.user) throw new Error('Could not send staff invitation')
      if (!target) {
        const {error} = await admin.from('booking_staff_access').insert({
          user_id:data.user.id, role:'pending', invited_role:body.role,
        })
        if (error) throw error
      }
      return send(201, {})
    }

    const password = body?.password
    if (!validPassword(password)) {
      return send(400, { error: 'Use 12–72 characters with no spaces at the start or end.' })
    }

    if (body?.action === 'create') {
      const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!/^[a-z][a-z0-9_-]{2,31}$/.test(username) || !name || name.length > 60) {
        return send(400, {error:'Enter a name and a username with 3–32 letters, numbers, underscores or hyphens.'})
      }
      if (['peta','kett','successpadel'].includes(username) || accounts.some(({user}) =>
        user.app_metadata.booking_username === username || user.app_metadata.booking_staff_username === username)) {
        return send(409, {error:'That username is already in use.'})
      }
      const {data, error} = await admin.auth.admin.createUser({
        email: username+'@staff.successpadel.local', email_confirm: true, password,
        app_metadata: {booking_staff_username:username, booking_display_name:name},
      })
      if (error?.code === 'email_exists') return send(409, {error:'That username is already in use.'})
      if (error?.code === 'weak_password') return send(400, {error:'Choose a stronger password.'})
      if (error || !data.user) throw new Error('Could not create staff user')
      const {error: assignmentError} = await admin.from('booking_staff_access')
        .insert({user_id:data.user.id, role:'front_desk'})
      if (assignmentError) {
        await admin.auth.admin.deleteUser(data.user.id)
        throw assignmentError
      }
      return send(201, {})
    }

    if (body?.action === 'reset') {
      const target = accounts.find(({user, role}) => user.id === body.id && assignableRoles.includes(role) &&
        (user.app_metadata.booking_staff_invite === 'accepted' ||
          (typeof user.app_metadata.booking_staff_username === 'string' &&
           user.email === user.app_metadata.booking_staff_username+'@staff.successpadel.local')))
      if (!target) return send(404, {error:'Staff account unavailable.'})
      const {error} = await admin.auth.admin.updateUserById(target.user.id, {password})
      if (error?.code === 'weak_password') return send(400, {error:'Choose a stronger password.'})
      if (error && error.code !== 'same_password') throw error
      return send(200, {})
    }
    if (body?.action) return send(400, {error:'Invalid account action.'})
    let staffId = shared?.user.id
    let createdNow = false

    if (!staffId) {
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: sharedEmail, email_confirm: true, password,
        app_metadata: { booking_front_desk: true },
      })
      if (!createError && created.user) {
        staffId = created.user.id
        createdNow = true
      } else if (createError?.code === 'weak_password') {
        return send(400, { error: 'Choose a stronger password.' })
      } else if (createError?.code === 'email_exists') {
        // Recover if account creation succeeded and assigning its role was interrupted.
        for (let page = 1; page <= 50 && !staffId; page++) {
          const { data, error: lookupError } = await admin.auth.admin.listUsers({page, perPage:200})
          if (lookupError) throw lookupError
          const existing = data.users.find((account) => account.email === sharedEmail)
          if (existing) {
            if (existing.app_metadata.booking_front_desk !== true) throw new Error('Email already in use')
            staffId = existing.id
          }
          if (data.users.length < 200) break
        }
      }
    }

    if (!staffId) throw new Error('Could not find the front desk account')
    const { data: staff, error: staffError } = await admin.auth.admin.getUserById(staffId)
    if (staffError || staff.user?.email !== sharedEmail ||
        staff.user.app_metadata.booking_front_desk !== true) {
      throw new Error('Unexpected front desk account')
    }
    const { data: assignedRole, error: roleError } = await admin.from('booking_staff_access')
      .select('role').eq('user_id', staffId).maybeSingle()
    if (roleError || (assignedRole && assignedRole.role !== 'front_desk')) {
      throw new Error('Unexpected front desk role')
    }

    if (!createdNow) {
      const { error: updateError } = await admin.auth.admin.updateUserById(staffId, { password })
      if (updateError?.code === 'weak_password') return send(400, { error: 'Choose a stronger password.' })
      if (updateError && updateError.code !== 'same_password') throw updateError
    }
    const { error: saveError } = await admin.from('booking_staff_access')
      .upsert({ user_id: staffId, role: 'front_desk' }, { onConflict: 'user_id', ignoreDuplicates: true })
    if (saveError) throw saveError
    return send(200, {})
  } catch {
    return send(503, { error: 'Could not manage staff accounts. Try again.' })
  }
})
