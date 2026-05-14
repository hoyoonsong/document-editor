import { useState } from 'react'

type Props = {
  open: boolean
  initialText: string
  initialUrl: string
  onApply: (text: string, url: string) => void
  onRemove: () => void
  onClose: () => void
}

export function LinkModal({
  open,
  initialText,
  initialUrl,
  onApply,
  onRemove,
  onClose,
}: Props) {
  if (!open) return null

  return (
    <LinkModalContent
      key={`${initialText}\u0000${initialUrl}`}
      initialText={initialText}
      initialUrl={initialUrl}
      onApply={onApply}
      onRemove={onRemove}
      onClose={onClose}
    />
  )
}

function LinkModalContent({
  initialText,
  initialUrl,
  onApply,
  onRemove,
  onClose,
}: Omit<Props, 'open'>) {
  const [text, setText] = useState(initialText)
  const [url, setUrl] = useState(initialUrl)

  const canApply = url.trim().length > 0

  return (
    <div className="docs-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="docs-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="link-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="link-modal-title" className="docs-modal__title">
          Insert link
        </h2>
        <label className="docs-field">
          <span>Text</span>
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoComplete="off"
          />
        </label>
        <label className="docs-field">
          <span>Link</span>
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://"
            autoComplete="off"
          />
        </label>
        <div className="docs-modal__actions docs-modal__actions--spread">
          <button type="button" className="docs-btn" onClick={onRemove}>
            Remove link
          </button>
          <div className="docs-modal__actions-right">
            <button type="button" className="docs-btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="docs-btn docs-btn--primary"
              disabled={!canApply}
              onClick={() => {
                onApply(text, url.trim())
                onClose()
              }}
            >
              Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
