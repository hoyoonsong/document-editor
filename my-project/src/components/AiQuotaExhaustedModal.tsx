import { useEffect, useState } from 'react'
import { openPremiumCheckout } from '../lib/aiCheckout'

export type AiQuotaFeature = 'autofill' | 'agent'

type Props = {
  open: boolean
  feature: AiQuotaFeature
  onContinueWithoutTools: () => void
  onClose: () => void
}

function featureLabel(feature: AiQuotaFeature): string {
  return feature === 'autofill' ? 'inline autofill' : 'document tools in the assistant'
}

export function AiQuotaExhaustedModal({
  open,
  feature,
  onContinueWithoutTools,
  onClose,
}: Props) {
  const [checkoutBusy, setCheckoutBusy] = useState(false)
  const [checkoutErr, setCheckoutErr] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !checkoutBusy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, checkoutBusy, onClose])

  if (!open) return null

  const handleUpgrade = async () => {
    setCheckoutErr(null)
    setCheckoutBusy(true)
    const result = await openPremiumCheckout()
    setCheckoutBusy(false)
    if (!result.ok) setCheckoutErr(result.error)
  }

  return (
    <div
      className="docs-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !checkoutBusy) onClose()
      }}
    >
      <div
        className="docs-modal docs-modal--confirm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-quota-modal-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="ai-quota-modal-title" className="docs-modal__title">
          Monthly AI limit reached
        </h2>
        <p className="docs-modal__message">
          You&apos;ve used your plan&apos;s AI allowance for this month. Upgrade for more{' '}
          {featureLabel(feature)}, or continue with a basic assistant that can chat but cannot use
          document tools or inline autofill.
        </p>
        {checkoutErr ? <p className="docs-modal__error">{checkoutErr}</p> : null}
        <div className="docs-modal__actions docs-modal__actions--stack">
          <button
            type="button"
            className="docs-btn docs-btn--primary"
            onClick={() => void handleUpgrade()}
            disabled={checkoutBusy}
          >
            {checkoutBusy ? 'Opening checkout…' : 'Upgrade plan'}
          </button>
          <button
            type="button"
            className="docs-btn"
            onClick={onContinueWithoutTools}
            disabled={checkoutBusy}
          >
            Continue without tools
          </button>
          <button
            type="button"
            className="docs-btn docs-btn--ghost"
            onClick={onClose}
            disabled={checkoutBusy}
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  )
}
