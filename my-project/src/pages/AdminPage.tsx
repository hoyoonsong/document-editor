/* eslint-disable react-hooks/set-state-in-effect -- load grid on mount */
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import type { Database } from '../types/database'

type ProfileRow = Database['public']['Tables']['profiles']['Row']

export function AdminPage() {
  const [rows, setRows] = useState<ProfileRow[]>([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: false })
    setLoading(false)
    if (error) {
      setMsg(error.message)
      return
    }
    setRows((data ?? []) as ProfileRow[])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const setTier = async (id: string, tier: ProfileRow['subscription_tier']) => {
    setMsg(null)
    const { error } = await supabase.from('profiles').update({ subscription_tier: tier }).eq('id', id)
    if (error) setMsg(error.message)
    else void load()
  }

  const setRole = async (id: string, role: ProfileRow['role']) => {
    setMsg(null)
    const { error } = await supabase.from('profiles').update({ role }).eq('id', id)
    if (error) setMsg(error.message)
    else void load()
  }

  return (
    <div className="admin-page">
      <header className="admin-header">
        <Link to="/">← Home</Link>
        <h1>Admin</h1>
      </header>
      {msg ? <p className="lander-error">{msg}</p> : null}
      {loading ? (
        <p>Loading…</p>
      ) : (
        <table className="admin-table">
          <thead>
            <tr>
              <th>Email</th>
              <th>Role</th>
              <th>Tier</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.email ?? r.id.slice(0, 8)}</td>
                <td>{r.role}</td>
                <td>{r.subscription_tier}</td>
                <td className="admin-actions">
                  <button type="button" onClick={() => void setTier(r.id, 'free')}>
                    Free
                  </button>
                  <button type="button" onClick={() => void setTier(r.id, 'premium')}>
                    Premium
                  </button>
                  <button type="button" onClick={() => void setTier(r.id, 'enterprise')}>
                    Enterprise
                  </button>
                  <button type="button" onClick={() => void setRole(r.id, 'admin')}>
                    Make admin
                  </button>
                  <button type="button" onClick={() => void setRole(r.id, 'user')}>
                    Remove admin
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
