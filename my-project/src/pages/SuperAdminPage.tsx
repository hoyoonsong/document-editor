/* eslint-disable react-hooks/set-state-in-effect -- load grid on mount */
import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { AdminSegmented, AdminToggle } from '../components/admin/AdminControls'
import { useAuth } from '../auth/AuthProvider'
import { isSuperadmin } from '../lib/platformAdmin'
import { supabase } from '../lib/supabaseClient'
import type { Database } from '../types/database'

type ProfileRow = Database['public']['Tables']['profiles']['Row']
type PermissionsRow = Database['public']['Tables']['user_feature_permissions']['Row']

type AdminUserRow = ProfileRow & {
  user_feature_permissions: PermissionsRow | PermissionsRow[] | null
}

const TIERS: ProfileRow['subscription_tier'][] = [
  'free',
  'plus',
  'premium',
  'max',
  'enterprise',
]
const ROLES: ProfileRow['role'][] = ['user', 'admin', 'superadmin']

function permissionsForRow(row: AdminUserRow): PermissionsRow | null {
  const p = row.user_feature_permissions
  if (!p) return null
  return Array.isArray(p) ? (p[0] ?? null) : p
}

function patchRowPermissions(
  row: AdminUserRow,
  patch: Partial<
    Pick<PermissionsRow, 'ai_autofill_enabled' | 'ai_report_visible' | 'ai_agent_enabled'>
  >,
): AdminUserRow {
  const existing = permissionsForRow(row)
  const next: PermissionsRow = {
    user_id: row.id,
    ai_autofill_enabled: existing?.ai_autofill_enabled ?? true,
    ai_report_visible: existing?.ai_report_visible ?? true,
    ai_agent_enabled: existing?.ai_agent_enabled ?? true,
    created_at: existing?.created_at ?? new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...patch,
  }
  return { ...row, user_feature_permissions: next }
}

export function SuperAdminPage() {
  const { profile: myProfile, refreshProfile, loading: authLoading } = useAuth()
  const superadmin = isSuperadmin(myProfile?.role)
  const [rows, setRows] = useState<AdminUserRow[]>([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState<string | null>(null)
  const [savingKey, setSavingKey] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setMsg(null)
    const { data, error } = await supabase
      .from('profiles')
      .select('*, user_feature_permissions(*)')
      .order('created_at', { ascending: false })
    setLoading(false)
    if (error) {
      setMsg(error.message)
      return
    }
    setRows((data ?? []) as AdminUserRow[])
  }, [])

  useEffect(() => {
    if (!superadmin) return
    void load()
  }, [load, superadmin])

  if (authLoading) {
    return (
      <div className="admin-page">
        <p className="admin-loading">Loading…</p>
      </div>
    )
  }

  if (!superadmin) {
    return <Navigate to="/admin" replace />
  }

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

  const setTier = async (id: string, tier: ProfileRow['subscription_tier']) => {
    const prev = rows.find((r) => r.id === id)
    if (!prev || prev.subscription_tier === tier) return
    setRows((list) => list.map((r) => (r.id === id ? { ...r, subscription_tier: tier } : r)))
    await withSave(`${id}:tier`, async () => {
      const { error } = await supabase.from('profiles').update({ subscription_tier: tier }).eq('id', id)
      if (error) throw error
    })
  }

  const setRole = async (id: string, role: ProfileRow['role']) => {
    const prev = rows.find((r) => r.id === id)
    if (!prev || prev.role === role) return
    setRows((list) => list.map((r) => (r.id === id ? { ...r, role } : r)))
    await withSave(`${id}:role`, async () => {
      const { error } = await supabase.from('profiles').update({ role }).eq('id', id)
      if (error) throw error
    })
  }

  const setPermission = async (
    userId: string,
    patch: Partial<
      Pick<PermissionsRow, 'ai_autofill_enabled' | 'ai_report_visible' | 'ai_agent_enabled'>
    >,
  ) => {
    const field =
      'ai_autofill_enabled' in patch
        ? 'autofill'
        : 'ai_agent_enabled' in patch
          ? 'agent'
          : 'report'
    const prev = rows.find((r) => r.id === userId)
    const perms = prev ? permissionsForRow(prev) : null
    if (!perms) {
      setMsg('No permissions row for this user')
      return
    }
    setRows((list) =>
      list.map((r) => (r.id === userId ? patchRowPermissions(r, patch) : r)),
    )
    await withSave(`${userId}:${field}`, async () => {
      const { error } = await supabase
        .from('user_feature_permissions')
        .update(patch)
        .eq('user_id', userId)
      if (error) throw error
      if (userId === myProfile?.id) await refreshProfile()
    })
  }

  return (
    <div className="admin-page">
      <header className="admin-header">
        <Link to="/">← Home</Link>
        <h1>Super admin</h1>
        <p className="admin-sub">
          Platform-wide user admin. Active options are highlighted. Click a different role, plan, or
          flip a switch to save immediately.
        </p>
        <p className="admin-sub">
          Org schools use <Link to="/admin">/admin</Link>.
        </p>
      </header>
      {msg ? <p className="lander-error admin-flash">{msg}</p> : null}
      {loading ? (
        <p className="admin-loading">Loading users…</p>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Plan</th>
                <th>Auto complete</th>
                <th>AI report</th>
                <th>AI agent</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const perms = permissionsForRow(r)
                const isSelf = r.id === myProfile?.id
                return (
                  <tr key={r.id} className={isSelf ? 'admin-row--self' : undefined}>
                    <td className="admin-user-cell">
                      <span className="admin-user-email">{r.email ?? r.id.slice(0, 8)}</span>
                      {isSelf ? <span className="admin-badge">You</span> : null}
                    </td>
                    <td>
                      <AdminSegmented
                        options={ROLES}
                        value={r.role}
                        onChange={(role) => void setRole(r.id, role)}
                        saving={savingKey === `${r.id}:role`}
                        labels={{
                          user: 'User',
                          admin: 'Admin',
                          superadmin: 'Super',
                        }}
                      />
                    </td>
                    <td>
                      <AdminSegmented
                        options={TIERS}
                        value={r.subscription_tier}
                        onChange={(tier) => void setTier(r.id, tier)}
                        saving={savingKey === `${r.id}:tier`}
                        labels={{
                          free: 'Free',
                          plus: 'Plus',
                          premium: 'Premium',
                          max: 'Max',
                          enterprise: 'Enterprise',
                        }}
                      />
                    </td>
                    <td>
                      <AdminToggle
                        checked={perms?.ai_autofill_enabled ?? true}
                        onChange={(on) =>
                          void setPermission(r.id, { ai_autofill_enabled: on })
                        }
                        disabled={!perms}
                        saving={savingKey === `${r.id}:autofill`}
                        labelOn="Enabled"
                        labelOff="Disabled"
                      />
                    </td>
                    <td>
                      <AdminToggle
                        checked={perms?.ai_report_visible ?? true}
                        onChange={(on) =>
                          void setPermission(r.id, { ai_report_visible: on })
                        }
                        disabled={!perms}
                        saving={savingKey === `${r.id}:report`}
                        labelOn="Visible"
                        labelOff="Hidden"
                      />
                    </td>
                    <td>
                      <AdminToggle
                        checked={perms?.ai_agent_enabled ?? true}
                        onChange={(on) =>
                          void setPermission(r.id, { ai_agent_enabled: on })
                        }
                        disabled={!perms}
                        saving={savingKey === `${r.id}:agent`}
                        labelOn="Shown"
                        labelOff="Hidden"
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!loading && rows.length === 0 ? (
            <p className="admin-loading">No users found.</p>
          ) : null}
        </div>
      )}
    </div>
  )
}
