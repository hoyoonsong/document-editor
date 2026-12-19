import { Link } from 'react-router-dom'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { SettingsNav } from '../components/SettingsNav'
import {
  deleteStyleSample,
  listStyleSampleOptions,
  type StyleSampleOption,
} from '../lib/autofillSettings'
import { canUseWritingStyleMemory } from '../lib/planFeatures'

export function SettingsAutofillPage() {
  const { user, profile } = useAuth()
  const styleMemory = canUseWritingStyleMemory({
    tier: profile?.subscription_tier,
    organizationId: profile?.organization_id,
  })
  const [samples, setSamples] = useState<StyleSampleOption[]>([])
  const [msg, setMsg] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!user?.id || !styleMemory) return
    setSamples(await listStyleSampleOptions(user.id))
  }, [user?.id, styleMemory])

  useEffect(() => {
    void reload()
  }, [reload])

  const handleDelete = async (id: string) => {
    setMsg(null)
    const result = await deleteStyleSample(id)
    if (!result.ok) {
      setMsg(result.error ?? 'Delete failed.')
      return
    }
    await reload()
  }

  return (
    <div className="settings-page">
      <header className="settings-header">
        <Link to="/settings">← Settings</Link>
        <h1>Writing samples</h1>
      </header>

      <SettingsNav />

      {!styleMemory ? (
        <section className="settings-card">
          <p className="settings-copy">
            Writing-style memory is on Max. Upgrade to save samples and have
            auto complete and Agent write in your voice.
          </p>
          <Link className="lander-btn lander-btn--primary" to="/pricing">
            See plans
          </Link>
        </section>
      ) : (
        <>
          <section className="settings-card">
            <p className="settings-copy">
              Manage saved writing samples. Add or choose samples while editing a document
              in the Assistant panel. Assignment prompts are saved per document in the
              editor.
            </p>
            {samples.length === 0 ? (
              <p className="settings-copy">No samples yet.</p>
            ) : (
              <ul className="autofill-sample-list">
                {samples.map((s) => (
                  <li key={s.id} className="autofill-sample-list__item">
                    <div className="autofill-sample-list__head">
                      <strong>
                        {s.title ?? 'Sample'} ({s.source})
                      </strong>
                      <button
                        type="button"
                        className="lander-btn lander-btn--ghost"
                        onClick={() => void handleDelete(s.id)}
                      >
                        Delete
                      </button>
                    </div>
                    <p className="autofill-sample-list__excerpt">
                      {s.excerpt_text.slice(0, 200)}
                      {s.excerpt_text.length > 200 ? '…' : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="settings-card">
            <h2>Google Drive</h2>
            <p className="settings-copy">
              Optional — import additional style samples from Drive.
            </p>
            <Link className="lander-btn lander-btn--ghost" to="/settings/integrations">
              Open integrations
            </Link>
          </section>
        </>
      )}

      {msg ? <p className="lander-hint">{msg}</p> : null}
    </div>
  )
}
