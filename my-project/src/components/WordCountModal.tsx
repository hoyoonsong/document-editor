import { countChars, countWords } from '../utils/wordCount'

type Props = {
  open: boolean
  text: string
  /** When true, counts apply only to the current selection (non-empty highlight). */
  countsSelection?: boolean
  onClose: () => void
}

export function WordCountModal({
  open,
  text,
  countsSelection = false,
  onClose,
}: Props) {
  if (!open) return null

  const words = countWords(text)
  const chars = countChars(text, false)
  const charsNoSpace = countChars(text, true)
  const scope = countsSelection ? "selection" : "document"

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
        {countsSelection ? (
          <p className="docs-wordcount-scope" id="wordcount-scope">
            Counts include only the highlighted text.
          </p>
        ) : null}
        <dl
          className="docs-wordcount-stats"
          aria-describedby={countsSelection ? "wordcount-scope" : undefined}
        >
          <div>
            <dt>Pages</dt>
            <dd>—</dd>
          </div>
          <div>
            <dt>{scope === "selection" ? "Words in selection" : "Words"}</dt>
            <dd>{words}</dd>
          </div>
          <div>
            <dt>
              {scope === "selection"
                ? "Characters in selection"
                : "Characters"}
            </dt>
            <dd>{chars}</dd>
          </div>
          <div>
            <dt>
              {scope === "selection"
                ? "Characters in selection (no spaces)"
                : "Characters excluding spaces"}
            </dt>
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
