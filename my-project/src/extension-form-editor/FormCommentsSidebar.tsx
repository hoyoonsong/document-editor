import type { CommentThread } from './FormSelectionToolbar'

type Props = {
  comments: CommentThread[]
  onFocus: (id: string) => void
  onResolve: (id: string) => void
  onDelete: (id: string) => void
  onClose: () => void
}

export function FormCommentsSidebar({
  comments,
  onFocus,
  onResolve,
  onDelete,
  onClose,
}: Props) {
  const open = comments.filter((c) => !c.resolved)
  const resolved = comments.filter((c) => c.resolved)

  return (
    <aside className="joc-comments-sidebar" aria-label="Comments">
      <header className="joc-comments-sidebar__head">
        <span className="joc-comments-sidebar__title">Comments</span>
        <button
          type="button"
          className="joc-btn ghost joc-btn-sm"
          title="Close comments"
          onClick={onClose}
        >
          ✕
        </button>
      </header>

      <div className="joc-comments-sidebar__list">
        {open.length === 0 && resolved.length === 0 ? (
          <p className="joc-comments-sidebar__empty">
            Select text and click Comment to leave a note.
          </p>
        ) : null}

        {open.map((c) => (
          <article key={c.id} className="joc-comment-card">
            <button
              type="button"
              className="joc-comment-card__quote"
              onClick={() => onFocus(c.id)}
              title="Jump to highlight"
            >
              {c.quote || 'Selection'}
            </button>
            <p className="joc-comment-card__body">{c.text}</p>
            <div className="joc-comment-card__actions">
              <button
                type="button"
                className="joc-btn ghost joc-btn-sm"
                onClick={() => onResolve(c.id)}
              >
                Resolve
              </button>
              <button
                type="button"
                className="joc-btn ghost joc-btn-sm"
                onClick={() => onDelete(c.id)}
              >
                Delete
              </button>
            </div>
          </article>
        ))}

        {resolved.length > 0 ? (
          <p className="joc-comments-sidebar__section">Resolved</p>
        ) : null}
        {resolved.map((c) => (
          <article key={c.id} className="joc-comment-card joc-comment-card--resolved">
            <button
              type="button"
              className="joc-comment-card__quote"
              onClick={() => onFocus(c.id)}
            >
              {c.quote || 'Selection'}
            </button>
            <p className="joc-comment-card__body">{c.text}</p>
            <div className="joc-comment-card__actions">
              <button
                type="button"
                className="joc-btn ghost joc-btn-sm"
                onClick={() => onDelete(c.id)}
              >
                Delete
              </button>
            </div>
          </article>
        ))}
      </div>
    </aside>
  )
}
