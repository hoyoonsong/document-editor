import { useState } from 'react'

type Props = {
  open: boolean
  initialText: string
  avatarLetter: string
  displayName: string
  onApply: (text: string) => void
  onClose: () => void
}

export function CommentModal({
  open,
  initialText,
  avatarLetter,
  displayName,
  onApply,
  onClose,
}: Props) {
  if (!open) return null

  return (
    <CommentModalContent
      key={initialText}
      initialText={initialText}
      avatarLetter={avatarLetter}
      displayName={displayName}
      onApply={onApply}
      onClose={onClose}
    />
  )
}

function CommentModalContent({
  initialText,
  avatarLetter,
  displayName,
  onApply,
  onClose,
}: Omit<Props, 'open'>) {
  const [text, setText] = useState(initialText)

  const canSubmit = text.trim().length > 0

  return (
    <div className="docs-modal-backdrop docs-modal-backdrop--comment" role="presentation" onClick={onClose}>
      <div
        className="docs-comment-composer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="comment-composer-name"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="docs-comment-composer__head">
          <div className="docs-comment-composer__avatar" aria-hidden>
            {avatarLetter}
          </div>
          <span id="comment-composer-name" className="docs-comment-composer__name">
            {displayName}
          </span>
        </header>
        <label className="docs-sr-only" htmlFor="comment-composer-field">
          Comment
        </label>
        <textarea
          id="comment-composer-field"
          className="docs-comment-composer__field"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Comment or add others with @"
          autoFocus
        />
        <footer className="docs-comment-composer__footer">
          <button type="button" className="docs-comment-composer__cancel" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="docs-comment-composer__submit"
            disabled={!canSubmit}
            onClick={() => {
              onApply(text.trim())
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
