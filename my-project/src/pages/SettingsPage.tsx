import { Link } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { SettingsNav } from '../components/SettingsNav'
import {
  hasStripeSubscription,
  openManageSubscription,
} from '../lib/aiCheckout'
import {
  fetchAgentQuotaRpc,
  fetchAutofillQuotaRpc,
} from '../lib/aiQuota'
import type { AiQuota } from '../lib/aiUsageLimits'
import {
  clearCopyHistoryInExtension,
  fetchCopyHistoryFromExtension,
  type ExtensionCopyEntry,
} from '../lib/extensionSettingsBridge'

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

function UsageBar({ label, quota }: { label: string; quota: AiQuota | null }) {
  if (!quota) {
    return (
      <div className="settings-usage-row">
        <div className="settings-usage-row__label">
          <span>{label}</span>
          <span>—</span>
        </div>
        <div className="settings-usage-bar" aria-hidden="true">
          <i style={{ width: '0%' }} />
        </div>
      </div>
    )
  }
  const pct =
    quota.limit > 0
      ? Math.min(100, Math.round((quota.used / quota.limit) * 100))
      : 0
  return (
    <div className="settings-usage-row">
      <div className="settings-usage-row__label">
        <span>{label}</span>
        <span>
          {quota.used} / {quota.limit}
        </span>
      </div>
      <div
        className="settings-usage-bar"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={quota.limit}
        aria-valuenow={quota.used}
        aria-label={`${label} usage`}
      >
        <i style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export function SettingsPage() {
  const { profile, user } = useAuth()
  const [bridgeError, setBridgeError] = useState<string | null>(null)
  const [copies, setCopies] = useState<ExtensionCopyEntry[]>([])
  const [loadingExt, setLoadingExt] = useState(true)
  const [msg, setMsg] = useState<string | null>(null)
  const [manageBusy, setManageBusy] = useState(false)
  const [autofillQuota, setAutofillQuota] = useState<AiQuota | null>(null)
  const [agentQuota, setAgentQuota] = useState<AiQuota | null>(null)
  const [usageLoading, setUsageLoading] = useState(true)

  const tier = profile?.subscription_tier ?? 'free'
  const billed = hasStripeSubscription(profile?.stripe_subscription_id)

  const reloadExtensionData = useCallback(async () => {
    setLoadingExt(true)
    setBridgeError(null)
    const copyResp = await fetchCopyHistoryFromExtension()
    if (!copyResp.ok) {
      setBridgeError(copyResp.error || 'Extension unavailable')
      setCopies([])
      setLoadingExt(false)
      return
    }
    setCopies(copyResp.copies)
    setLoadingExt(false)
  }, [])

  const reloadUsage = useCallback(async () => {
    setUsageLoading(true)
    const [fill, agent] = await Promise.all([
      fetchAutofillQuotaRpc(),
      fetchAgentQuotaRpc(),
    ])
    setAutofillQuota(fill)
    setAgentQuota(agent)
    setUsageLoading(false)
  }, [])

  useEffect(() => {
    void reloadExtensionData()
  }, [reloadExtensionData])

  useEffect(() => {
    void reloadUsage()
  }, [reloadUsage])

  const openManage = async () => {
    setManageBusy(true)
    setMsg(null)
    const result = await openManageSubscription({
      hasStripeSubscription: billed,
    })
    if (!result.ok) setMsg(result.error)
    setManageBusy(false)
  }

  const email = user?.email ?? profile?.email ?? null
  const planCopy = useMemo(() => {
    if (tier === 'enterprise') return 'Enterprise plan'
    if (tier === 'max') return 'Max plan'
    if (tier === 'premium') return 'Premium plan'
    if (tier === 'plus') return 'Plus plan'
    return 'Free plan'
  }, [tier])

  return (
    <div className="settings-page">
      <header className="settings-header">
        <Link to="/dashboard">← Documents</Link>
        <h1>Settings</h1>
        <p className="settings-copy">
          Account, subscription, usage, and extension preferences.
        </p>
      </header>

      <SettingsNav />

      <section className="settings-card">
        <h2>Account</h2>
        <p className="settings-copy">
          {email ? (
            <>
              Signed in as <strong>{email}</strong>
            </>
          ) : (
            'Signed in'
          )}
        </p>
        <div className="settings-plan-row">
          <span className={`settings-plan-badge${tier !== 'free' ? ' is-premium' : ''}`}>
            {planCopy}
          </span>
        </div>
      </section>

      <section className="settings-card">
        <h2>Subscription</h2>
        <p className="settings-copy">
          {billed
            ? 'Change plan, update payment method, or cancel anytime.'
            : 'Choose a paid plan to start billing. Manage subscription appears after checkout succeeds.'}
        </p>
        <ul className="settings-plan-list">
          <li>
            <strong>Free</strong>
            <span>Workspace and limited AI</span>
          </li>
          <li>
            <strong>Plus</strong>
            <span>Source citer</span>
          </li>
          <li>
            <strong>Premium</strong>
            <span>Research bot</span>
          </li>
          <li>
            <strong>Max</strong>
            <span>Writing-style memory</span>
          </li>
          <li>
            <strong>Enterprise</strong>
            <span>Higher team limits</span>
          </li>
        </ul>
        <div className="settings-plan-actions">
          {billed ? (
            <button
              type="button"
              className="lander-btn lander-btn--primary"
              disabled={manageBusy}
              onClick={() => void openManage()}
            >
              {manageBusy ? 'Opening…' : 'Manage subscription'}
            </button>
          ) : (
            <Link className="lander-btn lander-btn--gold" to="/pricing">
              See plans
            </Link>
          )}
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card__head">
          <h2>Usage</h2>
          <button
            type="button"
            className="lander-btn lander-btn--ghost"
            onClick={() => void reloadUsage()}
          >
            Refresh
          </button>
        </div>
        <p className="settings-copy">
          Monthly AI usage for your current plan. Counters reset each calendar month.
        </p>
        {usageLoading ? (
          <p className="settings-copy">Loading usage…</p>
        ) : (
          <div className="settings-usage">
            <UsageBar label="Auto complete" quota={autofillQuota} />
            <UsageBar label="Agent" quota={agentQuota} />
          </div>
        )}
      </section>

      <section className="settings-card">
        <div className="settings-card__head">
          <h2>Copy history</h2>
          {copies.length > 0 ? (
            <button
              type="button"
              className="lander-btn lander-btn--ghost"
              onClick={() =>
                void clearCopyHistoryInExtension().then(() => reloadExtensionData())
              }
            >
              Clear
            </button>
          ) : null}
        </div>
        <p className="settings-copy">
          Recent copies with the page URL and text. Used for paste-source context in
          documents.
        </p>
        {loadingExt ? (
          <p className="settings-copy">Loading from extension…</p>
        ) : bridgeError && copies.length === 0 ? (
          <p className="settings-copy">{bridgeError}</p>
        ) : copies.length === 0 ? (
          <p className="settings-copy">No copies recorded yet.</p>
        ) : (
          <ul className="settings-history-list">
            {copies.map((c) => (
              <li
                key={`${c.url}-${c.copiedAt}`}
                className="settings-history-item settings-history-item--stack"
              >
                <div className="settings-history-item__meta">
                  <strong>{c.hostname || 'site'}</strong>
                  <span>{formatWhen(c.copiedAt)}</span>
                </div>
                <a
                  className="settings-history-item__url"
                  href={c.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {c.url}
                </a>
                {c.text ? (
                  <p className="settings-history-item__text">{c.text}</p>
                ) : (
                  <p className="settings-copy">No text captured for this copy.</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {msg ? <p className="lander-hint">{msg}</p> : null}
    </div>
  )
}
