import { supabase } from './supabaseClient'

export type SchoolOrgRole = 'admin' | 'student'

export const CREATE_SCHOOL_ORG_AFTER_AUTH_KEY = 'createSchoolOrgAfterAuth'
export const PENDING_SCHOOL_ORG_NAME_KEY = 'pendingSchoolOrgName'

export type SchoolInviteInput = {
  email: string
  role: SchoolOrgRole
}

export function parseInviteEmails(raw: string): string[] {
  return raw
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
}

export function markCreateSchoolOrgAfterAuth(schoolName?: string) {
  try {
    sessionStorage.setItem(CREATE_SCHOOL_ORG_AFTER_AUTH_KEY, '1')
    const name = schoolName?.trim()
    if (name) sessionStorage.setItem(PENDING_SCHOOL_ORG_NAME_KEY, name)
  } catch {
    /* ignore */
  }
}

export function consumeCreateSchoolOrgAfterAuth(): boolean {
  try {
    const raw = sessionStorage.getItem(CREATE_SCHOOL_ORG_AFTER_AUTH_KEY)
    if (raw) sessionStorage.removeItem(CREATE_SCHOOL_ORG_AFTER_AUTH_KEY)
    return raw === '1'
  } catch {
    return false
  }
}

export function consumePendingSchoolOrgName(): string | null {
  try {
    const raw = sessionStorage.getItem(PENDING_SCHOOL_ORG_NAME_KEY)
    if (raw) sessionStorage.removeItem(PENDING_SCHOOL_ORG_NAME_KEY)
    const name = raw?.trim()
    return name || null
  } catch {
    return null
  }
}

export function peekPendingSchoolOrgName(): string | null {
  try {
    const raw = sessionStorage.getItem(PENDING_SCHOOL_ORG_NAME_KEY)?.trim()
    return raw || null
  } catch {
    return null
  }
}

export async function createBlankSchoolOrg(
  name = 'My school',
): Promise<{ ok: true; orgId: string } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc('school_org_self_create', {
    p_name: name.trim() || 'My school',
  })
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'Organization id missing' }
  return { ok: true, orgId: data }
}

export async function fetchSchoolOrgName(
  orgId: string,
): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  const { data, error } = await supabase
    .from('organizations')
    .select('name')
    .eq('id', orgId)
    .maybeSingle()
  if (error) return { ok: false, error: error.message }
  return { ok: true, name: data?.name?.trim() || 'My school' }
}

export async function inviteSchoolMembers(
  orgId: string,
  invites: SchoolInviteInput[],
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const payload = invites.map((i) => ({
    email: i.email.trim().toLowerCase(),
    role: i.role,
  }))
  const { data, error } = await supabase.rpc('school_org_invite_members', {
    p_org_id: orgId,
    p_invites: payload,
  })
  if (error) return { ok: false, error: error.message }
  return { ok: true, count: data ?? 0 }
}

export async function removeSchoolInvites(
  orgId: string,
  emails: string[],
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const payload = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))]
  if (payload.length === 0) return { ok: true, count: 0 }
  const { data, error } = await supabase.rpc('school_org_remove_invites', {
    p_org_id: orgId,
    p_emails: payload,
  })
  if (error) {
    if (/school_org_remove_invites|does not exist|schema cache/i.test(error.message)) {
      // Migration not applied yet — still allow local removal.
      return { ok: true, count: 0 }
    }
    return { ok: false, error: error.message }
  }
  return { ok: true, count: data ?? 0 }
}

export async function acceptSchoolInvite(): Promise<
  { ok: true; orgId: string | null } | { ok: false; error: string }
> {
  const { data, error } = await supabase.rpc('school_org_accept_invite')
  if (error) {
    // Migration not applied yet — ignore until school orgs ship.
    if (/school_org_accept_invite|does not exist|schema cache/i.test(error.message)) {
      return { ok: true, orgId: null }
    }
    return { ok: false, error: error.message }
  }
  return { ok: true, orgId: data }
}

export async function fetchSchoolSeatSummary(orgId: string): Promise<
  | { ok: true; memberCount: number; inviteCount: number; seatCount: number }
  | { ok: false; error: string }
> {
  const { data, error } = await supabase.rpc('school_org_seat_summary', {
    p_org_id: orgId,
  })
  if (error) return { ok: false, error: error.message }
  const row = Array.isArray(data) ? data[0] : data
  if (!row) {
    return { ok: false, error: 'Seat summary missing' }
  }
  return {
    ok: true,
    memberCount: Number(row.member_count ?? 0),
    inviteCount: Number(row.invite_count ?? 0),
    seatCount: Number(row.seat_count ?? 0),
  }
}

export async function listSchoolInvites(orgId: string): Promise<
  | { ok: true; invites: { id: string; email: string; role: SchoolOrgRole }[] }
  | { ok: false; error: string }
> {
  const { data, error } = await supabase
    .from('organization_invites')
    .select('id, email, role')
    .eq('org_id', orgId)
    .order('created_at', { ascending: true })
  if (error) return { ok: false, error: error.message }
  return {
    ok: true,
    invites: (data ?? []).map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role as SchoolOrgRole,
    })),
  }
}

export type SchoolPerson = {
  email: string
  role: SchoolOrgRole
  status: 'member' | 'invited'
}

export async function listSchoolPeople(orgId: string): Promise<
  { ok: true; people: SchoolPerson[] } | { ok: false; error: string }
> {
  const { data, error } = await supabase.rpc('school_org_list_people', {
    p_org_id: orgId,
  })
  if (error) {
    if (/school_org_list_people|does not exist|schema cache/i.test(error.message)) {
      const invites = await listSchoolInvites(orgId)
      if (!invites.ok) return invites
      return {
        ok: true,
        people: invites.invites.map((invite) => ({
          email: invite.email,
          role: invite.role,
          status: 'invited' as const,
        })),
      }
    }
    return { ok: false, error: error.message }
  }
  return {
    ok: true,
    people: (data ?? [])
      .map((row: { email?: string | null; role?: string | null; status?: string | null }) => ({
        email: String(row.email ?? '')
          .trim()
          .toLowerCase(),
        role: (row.role === 'admin' ? 'admin' : 'student') as SchoolOrgRole,
        status: (row.status === 'member' ? 'member' : 'invited') as
          | 'member'
          | 'invited',
      }))
      .filter((row: SchoolPerson) => row.email.includes('@')),
  }
}

export async function startSchoolAdminOAuth(
  redirectTo: string,
  schoolName?: string,
) {
  markCreateSchoolOrgAfterAuth(schoolName)
  const origin = window.location.origin.replace(/\/$/, '')
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${origin}${redirectTo.startsWith('/') ? redirectTo : `/${redirectTo}`}`,
      queryParams: {
        access_type: 'offline',
        prompt: 'consent',
      },
      scopes: 'openid email profile',
    },
  })
  return error ? { ok: false as const, error: error.message } : { ok: true as const }
}
