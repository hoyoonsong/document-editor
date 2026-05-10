import { countChars, countWords } from '../utils/wordCount'

type Props = {
  open: boolean
  text: string
  onClose: () => void
}

export function WordCountModal({ open, text, onClose }: Props) {
  if (!open) return null

  const words = countWords(text)
  const chars = countChars(text, false)
  const charsNoSpace = countChars(text, true)

  return (
    <div className="docs-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="docs-modal docs-modal--wordcount"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wordcount-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="wordcount-title" className="docs-modal__title">
          Word count
        </h2>
        <dl className="docs-wordcount-stats">
          <div>
            <dt>Pages</dt>
            <dd>—</dd>
          </div>
          <div>
            <dt>Words</dt>
            <dd>{words}</dd>
          </div>
          <div>
            <dt>Characters</dt>
            <dd>{chars}</dd>
          </div>
          <div>
            <dt>Characters excluding spaces</dt>
            <dd>{charsNoSpace}</dd>
          </div>
        </dl>
        <div className="docs-modal__actions">
          <button type="button" className="docs-btn docs-btn--primary" onClick={onClose}>
            OK
          </button>
        </div>
      </div>
    </div>
  )
}
