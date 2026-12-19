import { useEffect } from 'react'
import { Link } from 'react-router-dom'

export type AiQuotaFeature = 'autofill' | 'agent'

type Props = {
  open: boolean
  feature: AiQuotaFeature
  onContinueWithoutTools: () => void
  onClose: () => void
}

function featureLabel(feature: AiQuotaFeature): string {
  return feature === 'autofill' ? 'auto complete' : 'document tools in the assistant'
}

export function AiQuotaExhaustedModal({
  open,
  feature,
  onContinueWithoutTools,
  onClose,
}: Props) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="docs-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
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
          document tools or auto complete.
        </p>
        <div className="docs-modal__actions docs-modal__actions--stack">
          <Link to="/pricing" className="docs-btn docs-btn--primary">
            See plans
          </Link>
          <button
            type="button"
            className="docs-btn"
            onClick={onContinueWithoutTools}
          >
            Continue without tools
          </button>
          <button
            type="button"
            className="docs-btn docs-btn--ghost"
            onClick={onClose}
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  )
}
