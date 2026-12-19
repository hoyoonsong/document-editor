/* eslint-disable react-hooks/set-state-in-effect -- load grid on mount */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AdminSegmented, AdminToggle } from '../components/admin/AdminControls'
import {
  commitEmailChips,
  EmailChipField,
} from '../components/admin/EmailChipField'
import { useAuth } from '../auth/AuthProvider'
import { isAdminHost, mainSiteOrigin } from '../lib/padderHosts'
import { isSuperadmin } from '../lib/platformAdmin'
import {
  inviteSchoolMembers,
  removeSchoolInvites,
  type SchoolOrgRole,
} from '../lib/schoolOrg'
import { supabase } from '../lib/supabaseClient'
import type { Database } from '../types/database'
import './home.css'

type ProfileRow = Database['public']['Tables']['profiles']['Row']
type PermissionsRow = Database['public']['Tables']['user_feature_permissions']['Row']

type OrgMemberRow = {
  userId: string
  email: string
  orgRole: SchoolOrgRole
  permissions: PermissionsRow | null
}

type OrgInviteRow = {
  inviteId: string
  email: string
  orgRole: SchoolOrgRole
}

const ORG_ROLES: SchoolOrgRole[] = ['student', 'admin']

const FEATURE_COLUMNS = [
  {
    key: 'autofill',
    header: 'Auto complete',
    comingSoon: false as const,
    field: 'ai_autofill_enabled' as const,
    labelOn: 'Enabled',
    labelOff: 'Disabled',
  },
  {
    key: 'report',
    header: 'AI report',
    comingSoon: false as const,
    field: 'ai_report_visible' as const,
    labelOn: 'Visible',
    labelOff: 'Hidden',
  },
  {
    key: 'agent',
    header: 'AI agent',
    comingSoon: false as const,
    field: 'ai_agent_enabled' as const,
    labelOn: 'Shown',
    labelOff: 'Hidden',
  },
  {
    key: 'citer',
    header: 'Source citer',
    comingSoon: true as const,
  },
  {
    key: 'research',
    header: 'Research bot',
    comingSoon: true as const,
  },
] as const

function InvitePeopleModal({
  open,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean
  busy: boolean
  error: string | null
  onClose: () => void
  onSubmit: (emails: string[], role: SchoolOrgRole) => Promise<void>
}) {
  const [chips, setChips] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [role, setRole] = useState<SchoolOrgRole>('student')

  useEffect(() => {
    if (!open) return
    setChips([])
    setDraft('')
    setRole('student')
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busy, onClose])

  if (!open) return null

  return (
    <div
      className="docs-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div
        className="docs-modal docs-modal--confirm admin-invite-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-invite-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="admin-invite-title" className="docs-modal__title">
          Add people
        </h2>
        <p className="docs-modal__message">
          Invite by email. They join your organization when they sign in with that address.
        </p>

        <label className="admin-invite-field">
          <span>Role</span>
          <select
            className="schools-invite__role schools-invite__role--block"
            value={role}
            disabled={busy}
            onChange={(e) => setRole(e.target.value as SchoolOrgRole)}
          >
            <option value="student">Student</option>
            <option value="admin">Admin</option>
          </select>
        </label>

        <div className="admin-invite-field">
          <span>Emails</span>
          <EmailChipField
            chips={chips}
            draft={draft}
            disabled={busy}
            onChips={setChips}
            onDraft={setDraft}
          />
        </div>

        {error ? <p className="lander-error">{error}</p> : null}
        <div className="docs-modal__actions">
          <button type="button" className="docs-btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="docs-btn docs-btn--primary"
            disabled={busy || (chips.length === 0 && !draft.trim())}
            onClick={() => {
              const emails = commitEmailChips(chips, draft)
              setChips(emails)
              setDraft('')
              if (emails.length === 0) return
              void onSubmit(emails, role)
            }}
          >
            {busy ? 'Inviting…' : 'Send invites'}
          </button>
        </div>
      </div>
    </div>
  )
}

async function resolveSchoolOrgId(
  userId: string,
  preferredOrgId: string | null,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('organization_members')
    .select('org_id, role, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })

  if (error || !data || data.length === 0) return preferredOrgId

  if (data.length === 1) return data[0].org_id

  // Multiple memberships (duplicate school bug): prefer the org with the most
  // pending invites, then most members, and prefer admin memberships.
  const scored = await Promise.all(
    data.map(async (row) => {
      const [invitesRes, membersRes] = await Promise.all([
        supabase
          .from('organization_invites')
          .select('id', { count: 'exact', head: true })
          .eq('org_id', row.org_id),
        supabase
          .from('organization_members')
          .select('id', { count: 'exact', head: true })
          .eq('org_id', row.org_id),
      ])
      return {
        orgId: row.org_id as string,
        isAdmin: row.role === 'admin',
        preferred: preferredOrgId === row.org_id,
        invites: invitesRes.count ?? 0,
        members: membersRes.count ?? 0,
      }
    }),
  )

  scored.sort((a, b) => {
    if (a.invites !== b.invites) return b.invites - a.invites
    if (a.members !== b.members) return b.members - a.members
    if (a.isAdmin !== b.isAdmin) return a.isAdmin ? -1 : 1
    if (a.preferred !== b.preferred) return a.preferred ? -1 : 1
    return 0
  })

  return scored[0]?.orgId ?? preferredOrgId
}

export function AdminPage() {
  const { profile: myProfile } = useAuth()
  const preferredOrgId = myProfile?.organization_id ?? null
  const [orgId, setOrgId] = useState<string | null>(preferredOrgId)
  const [members, setMembers] = useState<OrgMemberRow[]>([])
  const [invites, setInvites] = useState<OrgInviteRow[]>([])
  const [orgName, setOrgName] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState<string | null>(null)
  const [savingKey, setSavingKey] = useState<string | null>(null)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteBusy, setInviteBusy] = useState(false)
  const [inviteErr, setInviteErr] = useState<string | null>(null)
  const [pendingOpen, setPendingOpen] = useState(false)
  const [search, setSearch] = useState('')
  const onAdminHost =
    typeof window !== 'undefined' && isAdminHost(window.location.hostname)
  const homeHref = onAdminHost ? mainSiteOrigin() : '/'
  const showSuperLink = isSuperadmin(myProfile?.role)

  const load = useCallback(async () => {
    setLoading(true)
    setMsg(null)

    if (!myProfile?.id) {
      setMembers([])
      setInvites([])
      setOrgName(null)
      setOrgId(null)
      setLoading(false)
      return
    }

    // If someone belongs to two schools (duplicate self-create bug), pick the
    // one that actually has the roster / pending invites.
    const resolvedOrgId = await resolveSchoolOrgId(myProfile.id, preferredOrgId)
    setOrgId(resolvedOrgId)

    if (!resolvedOrgId) {
      setMembers([])
      setInvites([])
      setOrgName(null)
      setLoading(false)
      return
    }

    const [membersRes, invitesRes, orgRes] = await Promise.all([
      supabase
        .from('organization_members')
        .select('role, user_id, profiles(id, email, user_feature_permissions(*))')
        .eq('org_id', resolvedOrgId),
      supabase
        .from('organization_invites')
        .select('id, email, role')
        .eq('org_id', resolvedOrgId)
        .order('created_at', { ascending: true }),
      supabase.from('organizations').select('name').eq('id', resolvedOrgId).maybeSingle(),
    ])

    setLoading(false)

    if (membersRes.error) {
      setMsg(membersRes.error.message)
      return
    }
    if (invitesRes.error) {
      setMsg(invitesRes.error.message)
      return
    }

    const nextMembers: OrgMemberRow[] = (membersRes.data ?? [])
      .flatMap((row) => {
        const profile = row.profiles as unknown as
          | (Pick<ProfileRow, 'id' | 'email'> & {
              user_feature_permissions: PermissionsRow | PermissionsRow[] | null
            })
          | null
        if (!profile?.id) return []
        const perms = profile.user_feature_permissions
        const permissions = Array.isArray(perms) ? (perms[0] ?? null) : perms
        return [
          {
            userId: profile.id,
            email: profile.email?.trim() || profile.id.slice(0, 8),
            orgRole: (row.role === 'admin' ? 'admin' : 'student') as SchoolOrgRole,
            permissions,
          },
        ]
      })
      .sort((a, b) => {
        if (a.orgRole !== b.orgRole) return a.orgRole === 'admin' ? -1 : 1
        return a.email.localeCompare(b.email)
      })

    const memberEmails = new Set(nextMembers.map((m) => m.email.toLowerCase()))
    const nextInvites: OrgInviteRow[] = (invitesRes.data ?? [])
      .map((row) => ({
        inviteId: row.id,
        email: String(row.email ?? '')
          .trim()
          .toLowerCase(),
        orgRole: (row.role === 'admin' ? 'admin' : 'student') as SchoolOrgRole,
      }))
      .filter((row) => row.email.includes('@') && !memberEmails.has(row.email))
      .sort((a, b) => a.email.localeCompare(b.email))

    setMembers(nextMembers)
    setInvites(nextInvites)
    setOrgName(orgRes.data?.name?.trim() || null)
  }, [myProfile?.id, preferredOrgId])

  useEffect(() => {
    void load()
  }, [load])

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return members
    return members.filter((m) => m.email.toLowerCase().includes(q))
  }, [members, search])

  const withSave = async (key: string, work: () => Promise<void>) => {
    setMsg(null)
    setSavingKey(key)
    try {
      await work()
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Update failed')
      await load()
    } finally {
      setSavingKey(null)
    }
  }

  const setOrgRole = async (userId: string, role: SchoolOrgRole) => {
    if (!orgId) return
    if (userId === myProfile?.id) {
      setMsg('You can’t change your own role here.')
      return
    }
    const prev = members.find((r) => r.userId === userId)
    if (!prev || prev.orgRole === role) return
    setMembers((list) =>
      list.map((r) => (r.userId === userId ? { ...r, orgRole: role } : r)),
    )
    await withSave(`${userId}:role`, async () => {
      const { error } = await supabase.rpc('school_org_set_member_role', {
        p_org_id: orgId,
        p_user_id: userId,
        p_role: role,
      })
      if (error) throw error
    })
  }

  const setPermission = async (
    userId: string,
    patch: Partial<
      Pick<PermissionsRow, 'ai_autofill_enabled' | 'ai_report_visible' | 'ai_agent_enabled'>
    >,
  ) => {
    if (userId === myProfile?.id) {
      setMsg('You can’t change your own feature settings here.')
      return
    }
    const field =
      'ai_autofill_enabled' in patch
        ? 'autofill'
        : 'ai_agent_enabled' in patch
          ? 'agent'
          : 'report'
    const prev = members.find((r) => r.userId === userId)
    if (!prev || !prev.permissions) {
      setMsg('No permissions row for this user')
      return
    }
    setMembers((list) =>
      list.map((r) =>
        r.userId === userId
          ? {
              ...r,
              permissions: {
                ...r.permissions!,
                ...patch,
                updated_at: new Date().toISOString(),
              },
            }
          : r,
      ),
    )
    await withSave(`${userId}:${field}`, async () => {
      const { error } = await supabase
        .from('user_feature_permissions')
        .update(patch)
        .eq('user_id', userId)
      if (error) throw error
    })
  }

  const removeInvite = async (email: string) => {
    if (!orgId) return
    setInvites((list) => list.filter((i) => i.email !== email))
    await withSave(`invite:${email}`, async () => {
      const result = await removeSchoolInvites(orgId, [email])
      if (!result.ok) throw new Error(result.error)
    })
  }

  const handleInvite = async (emails: string[], role: SchoolOrgRole) => {
    if (!orgId) return
    setInviteBusy(true)
    setInviteErr(null)
    const result = await inviteSchoolMembers(
      orgId,
      emails.map((email) => ({ email, role })),
    )
    setInviteBusy(false)
    if (!result.ok) {
      setInviteErr(result.error)
      return
    }
    setInviteOpen(false)
    setPendingOpen(true)
    setMsg(`Invited ${result.count} ${result.count === 1 ? 'person' : 'people'}.`)
    await load()
  }

  return (
    <div className="admin-page">
      <header className="admin-header">
        <div className="admin-header__top">
          {onAdminHost ? (
            <a href={homeHref}>← Home</a>
          ) : (
            <Link to="/">← Home</Link>
          )}
          {showSuperLink ? (
            <Link to="/superadmin" className="admin-header__super">
              Super admin →
            </Link>
          ) : null}
        </div>
        <div className="admin-header__title-row">
          <h1>School admin</h1>
          {orgId ? (
            <button
              type="button"
              className="admin-btn-primary"
              onClick={() => {
                setInviteErr(null)
                setInviteOpen(true)
              }}
            >
              Add people
            </button>
          ) : null}
        </div>
        <p className="admin-sub">
          {orgId
            ? `Showing people in ${orgName ?? 'your organization'}. Switch student/admin or flip a tool to save immediately.`
            : 'Create a school first to manage people and AI tools.'}
        </p>
        {!orgId ? (
          <p className="admin-hint">
            No organization yet —{' '}
            <Link to="/schools/setup">set up your school</Link> to invite students and admins.
          </p>
        ) : null}
      </header>
      {msg ? <p className="lander-error admin-flash">{msg}</p> : null}
      {loading ? (
        <p className="admin-loading">Loading people…</p>
      ) : !orgId ? null : (
        <>
          <section className="admin-pending-panel">
            <button
              type="button"
              className="admin-pending-panel__toggle"
              aria-expanded={pendingOpen}
              onClick={() => setPendingOpen((open) => !open)}
            >
              <span className="admin-pending-panel__label">
                <i className="admin-pending-panel__mark" aria-hidden />
                Pending invites
              </span>
              <span className="admin-pending-panel__meta">
                <span className="admin-pending-panel__count">{invites.length}</span>
                <span
                  className={
                    pendingOpen
                      ? 'admin-pending-panel__chev is-open'
                      : 'admin-pending-panel__chev'
                  }
                  aria-hidden
                >
                  ›
                </span>
              </span>
            </button>
            {pendingOpen ? (
              <div className="admin-pending-panel__body">
                {invites.length === 0 ? (
                  <p className="admin-pending-panel__empty">No pending invites.</p>
                ) : (
                  <ul className="admin-pending-panel__list">
                    {invites.map((invite) => (
                      <li key={invite.inviteId} className="admin-pending-panel__row">
                        <div className="admin-pending-panel__person">
                          <span className="admin-user-email">{invite.email}</span>
                          <span className="admin-badge admin-badge--invite">
                            {invite.orgRole === 'admin' ? 'Admin' : 'Student'}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="admin-pending-panel__remove"
                          disabled={savingKey === `invite:${invite.email}`}
                          onClick={() => void removeInvite(invite.email)}
                        >
                          {savingKey === `invite:${invite.email}` ? 'Removing…' : 'Remove'}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </section>

          <div className="admin-people-toolbar">
            <label className="admin-search">
              <span className="visually-hidden">Search people</span>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search people by email"
              />
            </label>
            <span className="admin-people-count">
              {filteredMembers.length}
              {search.trim() ? ` of ${members.length}` : ''} people
            </span>
          </div>

          <div className="admin-table-wrap">
            <table className="admin-table admin-table--org">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  {FEATURE_COLUMNS.map((col) => (
                    <th key={col.key}>{col.header}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredMembers.map((r) => {
                  const isSelf = r.userId === myProfile?.id
                  return (
                    <tr key={r.userId} className={isSelf ? 'admin-row--self' : undefined}>
                      <td className="admin-user-cell">
                        <span className="admin-user-email">{r.email}</span>
                        {isSelf ? <span className="admin-badge">You</span> : null}
                      </td>
                      <td>
                        <AdminSegmented
                          options={ORG_ROLES}
                          value={r.orgRole}
                          onChange={(role) => void setOrgRole(r.userId, role)}
                          readOnly={isSelf}
                          saving={savingKey === `${r.userId}:role`}
                          labels={{ student: 'Student', admin: 'Admin' }}
                        />
                      </td>
                      {FEATURE_COLUMNS.map((col) => (
                        <td key={col.key}>
                          {col.comingSoon ? (
                            <AdminToggle
                              checked={false}
                              onChange={() => undefined}
                              comingSoon
                            />
                          ) : (
                            <AdminToggle
                              checked={Boolean(r.permissions?.[col.field])}
                              onChange={(on) =>
                                void setPermission(r.userId, { [col.field]: on })
                              }
                              readOnly={isSelf}
                              disabled={!r.permissions}
                              saving={savingKey === `${r.userId}:${col.key}`}
                              labelOn={col.labelOn}
                              labelOff={col.labelOff}
                            />
                          )}
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {members.length === 0 ? (
              <p className="admin-loading">No people yet — add someone to get started.</p>
            ) : filteredMembers.length === 0 ? (
              <p className="admin-loading">No people match “{search.trim()}”.</p>
            ) : null}
          </div>
        </>
      )}

      <InvitePeopleModal
        open={inviteOpen}
        busy={inviteBusy}
        error={inviteErr}
        onClose={() => {
          if (!inviteBusy) setInviteOpen(false)
        }}
        onSubmit={handleInvite}
      />
    </div>
  )
}
