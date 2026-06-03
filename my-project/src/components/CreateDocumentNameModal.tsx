import { useEffect, useRef, useState } from 'react'

type Props = {
  open: boolean
  initialTitle: string
  busy?: boolean
  error?: string | null
  onCancel: () => void
  onConfirm: (title: string) => void
}

export function CreateDocumentNameModal({
  open,
  initialTitle,
  busy,
  error,
  onCancel,
  onConfirm,
}: Props) {
  const [title, setTitle] = useState(initialTitle)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setTitle(initialTitle)
    const t = window.setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 0)
    return () => clearTimeout(t)
  }, [open, initialTitle])

  if (!open) return null

  const submit = () => {
    const trimmed = title.trim()
    if (!trimmed || busy) return
    onConfirm(trimmed)
  }

  return (
    <div
      className="docs-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel()
      }}
    >
      <div
        className="create-doc-name-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-doc-name-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="create-doc-name-title" className="create-doc-name-modal__title">
          Name your document
        </h2>
        <p className="create-doc-name-modal__hint">
          Press Enter to open it, like Google Docs.
        </p>
        <input
          ref={inputRef}
          type="text"
          className="create-doc-name-modal__input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              submit()
            }
            if (e.key === 'Escape' && !busy) onCancel()
          }}
          disabled={busy}
          aria-label="Document name"
        />
        {error ? <p className="lander-error">{error}</p> : null}
        <div className="create-doc-name-modal__actions">
          <button
            type="button"
            className="lander-btn lander-btn--ghost"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="button"
            className="lander-btn lander-btn--primary"
            onClick={submit}
            disabled={busy || !title.trim()}
          >
            {busy ? 'Opening…' : 'Open'}
          </button>
        </div>
      </div>
    </div>
  )
}
