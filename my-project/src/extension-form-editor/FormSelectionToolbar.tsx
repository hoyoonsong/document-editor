import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { FormCommentReply } from '../lib/formDocBody'

type CommentThread = {
  id: string
  text: string
  quote: string
  resolved: boolean
  updatedAt?: string | null
  author?: string
  replies?: FormCommentReply[]
}

type Props = {
  editor: Editor | null
  onComment: () => void
  onAgent?: () => void
  agentEnabled?: boolean
}

type ToolbarPos = { top: number; left: number; place: 'above' | 'below' }

const TOOLBAR_H = 36
const GAP = 10

export function FormSelectionToolbar({
  editor,
  onComment,
  onAgent,
  agentEnabled = false,
}: Props) {
  const [pos, setPos] = useState<ToolbarPos | null>(null)
  const [active, setActive] = useState({ bold: false, italic: false, underline: false })
  const [visible, setVisible] = useState(false)
  const barRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!editor) {
      setVisible(false)
      setPos(null)
      return
    }

    const update = () => {
      const { from, to, empty } = editor.state.selection
      setActive({
        bold: editor.isActive('bold'),
        italic: editor.isActive('italic'),
        underline: editor.isActive('underline'),
      })

      if (empty || from === to) {
        setVisible(false)
        setPos(null)
        return
      }
      setVisible(true)

      const start = editor.view.coordsAtPos(from)
      const end = editor.view.coordsAtPos(to)
      const selTop = Math.min(start.top, end.top)
      const selBottom = Math.max(start.bottom, end.bottom)
      const selLeft = Math.min(start.left, end.left)
      const selRight = Math.max(start.right, end.right)
      const mid = (selLeft + selRight) / 2

      const main = editor.view.dom.closest('.joc-main') as HTMLElement | null
      const clip = main?.getBoundingClientRect() ?? {
        top: 0,
        left: 0,
        right: window.innerWidth,
        bottom: window.innerHeight,
      }

      const barW = barRef.current?.offsetWidth || 200
      let place: 'above' | 'below' = 'above'
      let top = selTop - TOOLBAR_H - GAP
      if (top < clip.top + 4) {
        place = 'below'
        top = selBottom + GAP
      }
      top = Math.max(clip.top + 4, Math.min(top, clip.bottom - TOOLBAR_H - 4))

      let left = mid - barW / 2
      left = Math.max(clip.left + 8, Math.min(left, clip.right - barW - 8))

      setPos({ top, left, place })
    }

    editor.on('selectionUpdate', update)
    editor.on('transaction', update)
    const win = editor.view.dom.ownerDocument.defaultView
    win?.addEventListener('resize', update)
    const main = editor.view.dom.closest('.joc-main')
    main?.addEventListener('scroll', update, { passive: true })
    update()
    return () => {
      editor.off('selectionUpdate', update)
      editor.off('transaction', update)
      win?.removeEventListener('resize', update)
      main?.removeEventListener('scroll', update)
    }
  }, [editor])

  useLayoutEffect(() => {
    if (!visible || !editor || !barRef.current || !pos) return
    const { from, to, empty } = editor.state.selection
    if (empty || from === to) return
    const start = editor.view.coordsAtPos(from)
    const end = editor.view.coordsAtPos(to)
    const mid =
      (Math.min(start.left, end.left) + Math.max(start.right, end.right)) / 2
    const main = editor.view.dom.closest('.joc-main') as HTMLElement | null
    const clip = main?.getBoundingClientRect()
    if (!clip) return
    const barW = barRef.current.offsetWidth
    const left = Math.max(
      clip.left + 8,
      Math.min(mid - barW / 2, clip.right - barW - 8),
    )
    if (Math.abs(left - pos.left) > 1) {
      setPos((p) => (p ? { ...p, left } : p))
    }
  }, [visible, editor, pos?.top, pos?.place])

  if (!editor || !visible || !pos) return null

  return (
    <div
      ref={barRef}
      className={`joc-sel-toolbar joc-sel-toolbar--${pos.place}`}
      style={{ top: pos.top, left: pos.left }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        type="button"
        className={`joc-sel-btn${active.bold ? ' is-active' : ''}`}
        title="Bold"
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <strong>B</strong>
      </button>
      <button
        type="button"
        className={`joc-sel-btn${active.italic ? ' is-active' : ''}`}
        title="Italic"
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <em>I</em>
      </button>
      <button
        type="button"
        className={`joc-sel-btn${active.underline ? ' is-active' : ''}`}
        title="Underline"
        onClick={() => editor.chain().focus().toggleUnderline().run()}
      >
        <span style={{ textDecoration: 'underline' }}>U</span>
      </button>
      <span className="joc-sel-sep" />
      <button
        type="button"
        className="joc-sel-btn joc-sel-btn-wide"
        title="Add comment"
        onClick={onComment}
      >
        Comment
      </button>
      {agentEnabled && onAgent ? (
        <button
          type="button"
          className="joc-sel-btn joc-sel-btn-wide"
          title="Ask the agent"
          onClick={onAgent}
        >
          Agent
        </button>
      ) : null}
    </div>
  )
}

export type { CommentThread }
