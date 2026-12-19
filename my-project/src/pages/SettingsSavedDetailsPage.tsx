import { Link } from 'react-router-dom'
import { useCallback, useEffect, useState } from 'react'
import { SettingsNav } from '../components/SettingsNav'
import {
  clearApplicantProfileInExtension,
  fetchApplicantProfileFromExtension,
  forgetApplicantHistoryInExtension,
  setAnswerTrackingInExtension,
} from '../lib/extensionSettingsBridge'

type SavedItem = {
  key: string
  answerId: string
  slotKey: string
  label: string
  value: string
  source?: string
  updatedAt: number
}

function formatWhen(ts: number): string {
  if (!ts) return '—'
  try {
    return new Date(ts).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
  } catch {
    return '—'
  }
}

function buildSavedItems(
  profile: Awaited<
    ReturnType<typeof fetchApplicantProfileFromExtension>
  >['profile'],
): SavedItem[] {
  const items: SavedItem[] = []
  const slots = profile?.slots && typeof profile.slots === 'object' ? profile.slots : {}
  const answers = Array.isArray(profile?.answers) ? profile.answers : []

  for (const [key, row] of Object.entries(slots)) {
    if (!row || typeof row.value !== 'string' || !row.value.trim() || row.derived) {
      continue
    }
    items.push({
      key: `slot:${key}`,
      answerId: '',
      slotKey: key,
      label: row.label || key,
      value: row.value,
      source: row.source,
      updatedAt: Number(row.updatedAt) || 0,
    })
  }

  for (const row of answers) {
    const value = row?.value || row?.answer
    if (!row || !value) continue
    if (
      row.slot &&
      slots[row.slot] &&
      !slots[row.slot]?.derived &&
      slots[row.slot]?.value === value
    ) {
      continue
    }
    items.push({
      key: `answer:${row.id || `${row.label}-${value}`}`,
      answerId: row.id || '',
      slotKey: typeof row.slot === 'string' ? row.slot : '',
      label: row.question || row.label || 'Question',
      value: String(value),
      source: row.source,
      updatedAt: Number(row.updatedAt) || 0,
    })
  }

  items.sort((a, b) => b.updatedAt - a.updatedAt)
  return items
}

export function SettingsSavedDetailsPage() {
  const [bridgeError, setBridgeError] = useState<string | null>(null)
  const [savedItems, setSavedItems] = useState<SavedItem[]>([])
  const [trackingEnabled, setTrackingEnabled] = useState(true)
  const [loadingExt, setLoadingExt] = useState(true)
  const [msg, setMsg] = useState<string | null>(null)

  const reloadExtensionData = useCallback(async () => {
    setLoadingExt(true)
    setBridgeError(null)
    const profileResp = await fetchApplicantProfileFromExtension()
    if (!profileResp.ok) {
      setBridgeError(profileResp.error || 'Extension unavailable')
      setSavedItems([])
      setLoadingExt(false)
      return
    }
    setSavedItems(buildSavedItems(profileResp.profile))
    setTrackingEnabled(profileResp.trackingEnabled)
    setLoadingExt(false)
  }, [])

  useEffect(() => {
    void reloadExtensionData()
  }, [reloadExtensionData])

  const onToggleTracking = async (enabled: boolean) => {
    setTrackingEnabled(enabled)
    const resp = await setAnswerTrackingInExtension(enabled)
    if (!resp.ok) {
      setMsg(resp.error || 'Could not update tracking')
      setTrackingEnabled(!enabled)
      return
    }
    await reloadExtensionData()
  }

  return (
    <div className="settings-page">
      <header className="settings-header">
        <Link to="/dashboard">← Documents</Link>
        <h1>Saved details</h1>
        <p className="settings-copy">
          Answers Padder remembers across forms so autofill can reuse them.
        </p>
      </header>

      <SettingsNav />

      <section className="settings-card">
        <div className="settings-card__head">
          <h2>Answer tracking</h2>
          <button
            type="button"
            className="lander-btn lander-btn--ghost"
            onClick={() => void reloadExtensionData()}
          >
            Refresh
          </button>
        </div>
        <label className="settings-toggle-row">
          <span>Track answers across forms and reuse later</span>
          <span className="settings-switch">
            <input
              type="checkbox"
              checked={trackingEnabled}
              onChange={(e) => void onToggleTracking(e.target.checked)}
            />
            <i />
          </span>
        </label>
        <p className="settings-copy">
          When this is on, answers you enter on forms are saved here for Autofill.
        </p>
      </section>

      <section className="settings-card">
        <div className="settings-card__head">
          <h2>Saved answers</h2>
        </div>
        {loadingExt ? (
          <p className="settings-copy">Loading from extension…</p>
        ) : bridgeError && savedItems.length === 0 ? (
          <p className="settings-copy">{bridgeError}</p>
        ) : !trackingEnabled ? (
          <p className="settings-copy">Tracking is off.</p>
        ) : savedItems.length === 0 ? (
          <p className="settings-copy">Nothing saved yet.</p>
        ) : (
          <ul className="settings-history-list">
            {savedItems.map((item) => (
              <li key={item.key} className="settings-history-item">
                <div className="settings-history-item__body">
                  <div className="settings-history-item__meta">
                    {formatWhen(item.updatedAt)}
                    {item.source ? ` · ${item.source}` : ''}
                  </div>
                  <div className="settings-history-item__q">
                    <span>Q</span>
                    {item.label}
                  </div>
                  <div className="settings-history-item__a">
                    <span>A</span>
                    {item.value}
                  </div>
                </div>
                <button
                  type="button"
                  className="lander-btn lander-btn--ghost"
                  onClick={() =>
                    void forgetApplicantHistoryInExtension({
                      answerId: item.answerId,
                      slotKey: item.slotKey,
                    }).then(async (resp) => {
                      if (!resp.ok) {
                        setMsg(resp.error || 'Could not clear')
                        return
                      }
                      setMsg('Cleared.')
                      await reloadExtensionData()
                    })
                  }
                >
                  Clear
                </button>
              </li>
            ))}
          </ul>
        )}
        {savedItems.length > 0 ? (
          <button
            type="button"
            className="lander-btn lander-btn--ghost"
            style={{ marginTop: 12 }}
            onClick={() =>
              void clearApplicantProfileInExtension().then(async (resp) => {
                if (!resp.ok) {
                  setMsg(resp.error || 'Could not clear saved details')
                  return
                }
                setMsg('All saved details cleared.')
                await reloadExtensionData()
              })
            }
          >
            Clear all saved details
          </button>
        ) : null}
      </section>

      {msg ? <p className="lander-hint">{msg}</p> : null}
    </div>
  )
}
