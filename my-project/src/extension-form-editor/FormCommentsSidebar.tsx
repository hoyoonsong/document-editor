import { useState } from 'react'
import type { FormCommentReply } from '../lib/formDocBody'
import type { CommentThread } from './FormSelectionToolbar'

type Props = {
  comments: CommentThread[]
  /** Signed-in account. Shown wherever a comment was saved as "You". */
  accountName?: string
  onFocus: (id: string) => void
  onResolve: (id: string) => void
  onReopen: (id: string) => void
  onDelete: (id: string) => void
  onReply: (id: string, text: string) => void
  onDeleteReply: (id: string, replyId: string) => void
  onClose: () => void
}

function formatWhen(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function shownAuthor(author: string | undefined, accountName?: string): string | undefined {
  const account = accountName?.trim()
  if (account && account !== 'You' && (!author || author === 'You')) return account
  return author
}

function Message({
  author,
  when,
  text,
  onDelete,
}: {
  author?: string
  when?: string | null
  text: string
  onDelete?: () => void
}) {
  const time = formatWhen(when)
  return (
    <div className="joc-comment-msg">
      {author || time || onDelete ? (
        <div className="joc-comment-msg__meta">
          {author ? <span className="joc-comment-msg__author">{author}</span> : <span />}
          {time ? <span className="joc-comment-msg__time">{time}</span> : null}
          {onDelete ? (
            <button type="button" className="joc-comment-msg__delete" onClick={onDelete}>
              Delete
            </button>
          ) : null}
        </div>
      ) : null}
      <p className="joc-comment-card__body">{text}</p>
    </div>
  )
}

function ReplyBox({ onReply }: { onReply: (text: string) => void }) {
  const [draft, setDraft] = useState('')
  const canSend = draft.trim().length > 0
  const send = () => {
    if (!canSend) return
    onReply(draft.trim())
    setDraft('')
  }
  return (
    <div className="joc-comment-replybox">
      <textarea
        rows={1}
        value={draft}
        placeholder="Reply…"
        aria-label="Reply"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            send()
          }
        }}
      />
      <button type="button" className="joc-btn primary joc-btn-sm" disabled={!canSend} onClick={send}>
        Reply
      </button>
    </div>
  )
}

function CommentCard({
  comment,
  accountName,
  onFocus,
  onResolve,
  onReopen,
  onDelete,
  onReply,
  onDeleteReply,
}: {
  comment: CommentThread
  accountName?: string
  onFocus: (id: string) => void
  onResolve: (id: string) => void
  onReopen: (id: string) => void
  onDelete: (id: string) => void
  onReply: (id: string, text: string) => void
  onDeleteReply: (id: string, replyId: string) => void
}) {
  const replies: FormCommentReply[] = comment.replies ?? []
  return (
    <article
      className={`joc-comment-card${comment.resolved ? ' joc-comment-card--resolved' : ''}`}
      data-comment-id={comment.id}
    >
      <button
        type="button"
        className="joc-comment-card__quote"
        onClick={() => onFocus(comment.id)}
        title="Jump to highlight"
      >
        {comment.quote || 'Selection'}
      </button>
      <Message
        author={shownAuthor(comment.author, accountName)}
        when={comment.updatedAt}
        text={comment.text}
      />
      {replies.length > 0 ? (
        <div className="joc-comment-replies">
          {replies.map((reply) => (
            <Message
              key={reply.id}
              author={shownAuthor(reply.author, accountName)}
              when={reply.createdAt}
              text={reply.text}
              onDelete={() => onDeleteReply(comment.id, reply.id)}
            />
          ))}
        </div>
      ) : null}
      {comment.resolved ? null : <ReplyBox onReply={(text) => onReply(comment.id, text)} />}
      <div className="joc-comment-card__actions">
        {comment.resolved ? (
          <button type="button" className="joc-btn ghost joc-btn-sm" onClick={() => onReopen(comment.id)}>
            Reopen
          </button>
        ) : (
          <button type="button" className="joc-btn ghost joc-btn-sm" onClick={() => onResolve(comment.id)}>
            Resolve
          </button>
        )}
        <button type="button" className="joc-btn ghost joc-btn-sm" onClick={() => onDelete(comment.id)}>
          Delete
        </button>
      </div>
    </article>
  )
}

export function FormCommentsSidebar({
  comments,
  accountName,
  onFocus,
  onResolve,
  onReopen,
  onDelete,
  onReply,
  onDeleteReply,
  onClose,
}: Props) {
  const byTime = (a: CommentThread, b: CommentThread) =>
    (a.updatedAt ?? '').localeCompare(b.updatedAt ?? '')
  const open = comments.filter((c) => !c.resolved).sort(byTime)
  const resolved = comments.filter((c) => c.resolved).sort(byTime)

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
          <CommentCard
            key={c.id}
            comment={c}
            accountName={accountName}
            onFocus={onFocus}
            onResolve={onResolve}
            onReopen={onReopen}
            onDelete={onDelete}
            onReply={onReply}
            onDeleteReply={onDeleteReply}
          />
        ))}

        {resolved.length > 0 ? <p className="joc-comments-sidebar__section">Resolved</p> : null}
        {resolved.map((c) => (
          <CommentCard
            key={c.id}
            comment={c}
            accountName={accountName}
            onFocus={onFocus}
            onResolve={onResolve}
            onReopen={onReopen}
            onDelete={onDelete}
            onReply={onReply}
            onDeleteReply={onDeleteReply}
          />
        ))}
      </div>
    </aside>
  )
}
