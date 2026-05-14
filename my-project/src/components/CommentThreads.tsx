/* eslint-disable react-refresh/only-export-components -- comment extraction is shared with the component that renders it. */
import type { Editor } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import { useEditorState } from '@tiptap/react'
import { useLayoutEffect, useState, type RefObject } from 'react'

export type CommentThread = {
  id: string
  text: string
  quote: string
  from: number
  to: number
  resolved: boolean
  updatedAt: string | null
}

export function extractCommentThreads(doc: PmNode): CommentThread[] {
  const byId = new Map<
    string,
    { from: number; to: number; quote: string; text: string; resolved: boolean; updatedAt: string | null }
  >()
  doc.descendants((node, pos) => {
    if (!node.isText) return
    const mark = node.marks.find((m) => m.type.name === 'docComment')
    if (!mark?.attrs?.id) return
    const id = String(mark.attrs.id)
    const text = String(mark.attrs.text ?? '')
    const chunk = node.text ?? ''
    const end = pos + node.nodeSize
    const resolved = mark.attrs.resolved === true
    const updatedAt = mark.attrs.updatedAt ? String(mark.attrs.updatedAt) : null
    const cur = byId.get(id)
    if (!cur) {
      byId.set(id, { from: pos, to: end, quote: chunk, text, resolved, updatedAt })
    } else {
      cur.from = Math.min(cur.from, pos)
      cur.to = Math.max(cur.to, end)
      cur.quote += chunk
      cur.resolved = cur.resolved && resolved
      cur.updatedAt = updatedAt ?? cur.updatedAt
    }
  })
  return Array.from(byId.entries()).map(([id, v]) => ({
    id,
    text: v.text,
    quote: v.quote,
    from: v.from,
    to: v.to,
    resolved: v.resolved,
    updatedAt: v.updatedAt,
  }))
}

type Props = {
  editor: Editor | null
  anchorRef: RefObject<HTMLElement | null>
  avatarLetter: string
  displayName: string
}

function formatTime(iso: string | null) {
  if (!iso) return ''
  try {
    const d = new Date(iso)
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  } catch {
    return ''
  }
}

export function CommentThreads({ editor, anchorRef, avatarLetter, displayName }: Props) {
  const threads = useEditorState({
    editor,
    selector: ({ editor: ed }) => (ed ? extractCommentThreads(ed.state.doc) : []),
  })

  const openThreads = (threads ?? []).filter((t) => !t.resolved)

  const [topById, setTopById] = useState<Record<string, number>>({})

  useLayoutEffect(() => {
    const anchor = anchorRef.current
    if (!editor || !anchor) return

    const scrollRoot = anchor.closest('.docs-page-wrap')

    const measure = () => {
      const el = anchorRef.current
      if (!el || !editor.view) return
      const view = editor.view
      const box = el.getBoundingClientRect()
      const list = extractCommentThreads(editor.state.doc).filter((t) => !t.resolved)
      const next: Record<string, number> = {}
      for (const t of list) {
        try {
          const c = view.coordsAtPos(Math.min(t.from, t.to))
          next[t.id] = Math.max(0, c.top - box.top)
        } catch {
          next[t.id] = 0
        }
      }
      setTopById(next)
    }

    const raf = () => requestAnimationFrame(measure)
    raf()
    editor.on('transaction', raf)
    editor.on('selectionUpdate', raf)
    window.addEventListener('resize', raf)
    window.addEventListener('scroll', raf, true)
    scrollRoot?.addEventListener('scroll', raf, { passive: true })
    return () => {
      editor.off('transaction', raf)
      editor.off('selectionUpdate', raf)
      window.removeEventListener('resize', raf)
      window.removeEventListener('scroll', raf, true)
      scrollRoot?.removeEventListener('scroll', raf)
    }
  }, [editor, anchorRef])

  if (!editor || openThreads.length === 0) return null

  const resolve = (id: string) => {
    editor.chain().focus().setDocCommentResolved(id, true).run()
  }
  const edit = (id: string, current: string) => {
    const next = window.prompt('Edit comment', current)
    if (next === null) return
    editor.chain().focus().updateDocCommentText(id, next).run()
  }

  return (
    <div className="docs-comment-threads" aria-label="Comments">
      {openThreads.map((t) => (
        <article
          key={t.id}
          className="docs-comment-thread"
          style={{ top: topById[t.id] ?? 0 }}
        >
          <header className="docs-comment-thread__head">
            <div className="docs-comment-thread__avatar" aria-hidden>
              {avatarLetter}
            </div>
            <div className="docs-comment-thread__meta">
              <span className="docs-comment-thread__author">{displayName}</span>
              <span className="docs-comment-thread__time">{formatTime(t.updatedAt)}</span>
            </div>
            <button
              type="button"
              className="docs-comment-thread__resolve-ic"
              title="Resolve"
              aria-label="Resolve comment"
              onClick={() => resolve(t.id)}
            >
              ✓
            </button>
            <button type="button" className="docs-comment-thread__more" title="More" aria-label="More options" disabled>
              ⋮
            </button>
          </header>
          <blockquote className="docs-comment-thread__quote">
            “{t.quote.trim().slice(0, 200)}
            {t.quote.length > 200 ? '…' : ''}”
          </blockquote>
          <p className="docs-comment-thread__body">{t.text}</p>
          <footer className="docs-comment-thread__actions">
            <button type="button" className="docs-comment-thread__btn" onClick={() => edit(t.id, t.text)}>
              Edit
            </button>
            <button
              type="button"
              className="docs-comment-thread__btn docs-comment-thread__btn--primary"
              onClick={() => resolve(t.id)}
            >
              Resolve
            </button>
          </footer>
        </article>
      ))}
    </div>
  )
}
