import { Link } from 'react-router-dom'
import { useCallback, useState } from 'react'
import { SettingsNav } from '../components/SettingsNav'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../auth/AuthProvider'
import { canUseWritingStyleMemory } from '../lib/planFeatures'

type DriveFile = { id: string; name: string; mimeType?: string }

const MAX_EXCERPT = 12000

export function SettingsIntegrationsPage() {
  const { session, user, profile } = useAuth()
  const styleMemory = canUseWritingStyleMemory({
    tier: profile?.subscription_tier,
    organizationId: profile?.organization_id,
  })
  const [files, setFiles] = useState<DriveFile[]>([])
  const [loading, setLoading] = useState(false)
  const [ingesting, setIngesting] = useState(false)
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [msg, setMsg] = useState<string | null>(null)
  const [linking, setLinking] = useState(false)

  const token = session?.provider_token

  const connectGoogleDrive = useCallback(async () => {
    setMsg(null)
    setLinking(true)
    const origin = window.location.origin.replace(/\/$/, '')
    const { error } = await supabase.auth.linkIdentity({
      provider: 'google',
      options: {
        redirectTo: `${origin}/settings/integrations`,
        scopes: 'https://www.googleapis.com/auth/drive.readonly',
        queryParams: {
          access_type: 'offline',
          prompt: 'consent',
          include_granted_scopes: 'true',
        },
      },
    })
    setLinking(false)
    if (error) setMsg(error.message)
  }, [])

  const loadDrive = useCallback(async () => {
    if (!token) {
      setMsg('Connect Google Drive below to grant read-only access for listing and importing files.')
      return
    }
    setLoading(true)
    setMsg(null)
    const { data, error } = await supabase.functions.invoke<{ files?: DriveFile[] }>(
      'drive-list',
      {
        body: { access_token: token },
      },
    )
    setLoading(false)
    if (error) {
      setMsg(error.message)
      return
    }
    setFiles(data?.files ?? [])
  }, [token])

  const ingest = useCallback(async () => {
    if (!token || !user?.id || !styleMemory) return
    const ids = Object.entries(selected)
      .filter(([, v]) => v)
      .map(([k]) => k)
    if (ids.length === 0) {
      setMsg('Select at least one file.')
      return
    }
    setIngesting(true)
    setMsg(null)
    const { data, error } = await supabase.functions.invoke<{ inserted?: number }>(
      'drive-ingest-sample',
      {
        body: {
          access_token: token,
          file_ids: ids,
          max_excerpt_chars: MAX_EXCERPT,
        },
      },
    )
    setIngesting(false)
    if (error) {
      setMsg(error.message)
      return
    }
    setMsg(`Stored ${data?.inserted ?? 0} sample(s). Used for future AI style context (prompt snippets).`)
    await supabase
      .from('profiles')
      .update({
        drive_scope_granted_at: new Date().toISOString(),
        style_corpus_updated_at: new Date().toISOString(),
      })
      .eq('id', user.id)
  }, [token, user, selected, styleMemory])

  const toggle = (id: string) => {
    setSelected((s) => ({ ...s, [id]: !s[id] }))
  }

  return (
    <div className="settings-page">
      <header className="settings-header">
        <Link to="/settings">← Settings</Link>
        <h1>Integrations</h1>
      </header>

      <SettingsNav />

      <section className="settings-card">
        <h2>Google Drive — writing style samples</h2>
        {!styleMemory ? (
          <>
            <p className="settings-copy">
              Drive writing samples are part of writing-style memory on Max.
            </p>
            <Link className="lander-btn lander-btn--primary" to="/pricing">
              See plans
            </Link>
          </>
        ) : (
          <>
        <p className="settings-copy">
          Pick Google Docs or text-like files. We store truncated excerpts as style reference for AI features (not foundation-model training).
        </p>
        {!token ? (
          <>
            <p className="settings-copy">
              Your account uses Google sign-in only. To import writing samples from Drive,
              connect Drive once — you stay signed in and we only request read-only Drive
              access.
            </p>
            <button
              type="button"
              className="lander-btn lander-btn--primary"
              onClick={() => void connectGoogleDrive()}
              disabled={linking}
            >
              {linking ? 'Redirecting to Google…' : 'Connect Google Drive'}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="lander-btn lander-btn--primary" onClick={() => void loadDrive()} disabled={loading}>
              {loading ? 'Loading…' : 'List recent Drive files'}
            </button>
            <ul className="drive-file-list">
              {files.map((f) => (
                <li key={f.id}>
                  <label className="drive-file-row">
                    <input
                      type="checkbox"
                      checked={Boolean(selected[f.id])}
                      onChange={() => toggle(f.id)}
                    />
                    <span>{f.name}</span>
                    <span className="drive-file-mime">{f.mimeType ?? ''}</span>
                  </label>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="lander-btn lander-btn--gold"
              onClick={() => void ingest()}
              disabled={ingesting || files.length === 0}
            >
              {ingesting ? 'Saving excerpts…' : 'Import selected excerpts'}
            </button>
          </>
        )}
          </>
        )}
        {msg ? <p className="lander-hint">{msg}</p> : null}
      </section>
    </div>
  )
}
