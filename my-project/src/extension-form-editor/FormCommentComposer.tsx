import { useState } from 'react'

type Props = {
  open: boolean
  quote: string
  onApply: (text: string) => void
  onClose: () => void
}

export function FormCommentComposer({ open, quote, onApply, onClose }: Props) {
  const [text, setText] = useState('')
  if (!open) return null

  const canSubmit = text.trim().length > 0

  return (
    <div className="joc-comment-backdrop" role="presentation" onClick={onClose}>
      <div
        className="joc-comment-composer"
        role="dialog"
        aria-modal="true"
        aria-label="Add comment"
        onClick={(e) => e.stopPropagation()}
      >
        {quote ? (
          <p className="joc-comment-composer__quote">{quote}</p>
        ) : null}
        <textarea
          className="joc-comment-composer__field"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Leave a comment…"
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            }
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canSubmit) {
              e.preventDefault()
              onApply(text.trim())
              setText('')
              onClose()
            }
          }}
        />
        <footer className="joc-comment-composer__footer">
          <button type="button" className="joc-btn ghost joc-btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="joc-btn primary joc-btn-sm"
            disabled={!canSubmit}
            onClick={() => {
              onApply(text.trim())
              setText('')
              onClose()
            }}
          >
            Comment
          </button>
        </footer>
      </div>
    </div>
  )
}
