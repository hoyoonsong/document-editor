import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { useLayoutEffect, useState, type RefObject } from 'react'
import type { ImageTextWrap } from '../extensions/docsImage'
import { IcCommentAdd } from './DocsIcons'

type Rect = { top: number; left: number; width: number; height: number }

type Props = {
  editor: Editor | null
  pageRef: RefObject<HTMLElement | null>
  onAddComment: () => void
}

const WRAPS: { id: ImageTextWrap; label: string }[] = [
  { id: 'inline', label: 'In line' },
  { id: 'wrap', label: 'Wrap' },
  { id: 'break', label: 'Break' },
  { id: 'behind', label: 'Behind' },
  { id: 'front', label: 'Front' },
]

function imageDomFromSelection(editor: Editor): HTMLElement | null {
  const sel = editor.state.selection
  if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'image') return null
  const d = editor.view.nodeDOM(sel.from)
  if (!d) return null
  if (d instanceof HTMLElement) return d
  return d.parentElement
}

export function ImageSelectionChrome({ editor, pageRef, onAddComment }: Props) {
  const [geo, setGeo] = useState<{ bar: Rect; rail: Rect; wrap: ImageTextWrap } | null>(null)

  useLayoutEffect(() => {
    if (!editor) return
    const scrollRoot = pageRef.current?.closest('.docs-page-wrap') ?? null
    const measure = () => {
      const page = pageRef.current
      if (!page) {
        setGeo(null)
        return
      }
      const dom = imageDomFromSelection(editor)
      const sel = editor.state.selection
      if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'image' || !dom) {
        setGeo(null)
        return
      }
      const wrap = (sel.node.attrs.textWrap as ImageTextWrap) || 'inline'
      const ib = dom.getBoundingClientRect()
      const pb = page.getBoundingClientRect()
      const left = ib.left - pb.left
      const top = ib.top - pb.top
      const w = ib.width
      const h = ib.height
      const barTop = top + h + 6
      const barLeft = left
      const railLeft = left + w + 8
      const railTop = top + h * 0.15
      setGeo({
        wrap,
        bar: { top: barTop, left: barLeft, width: Math.min(280, w + 40), height: 36 },
        rail: { top: railTop, left: railLeft, width: 40, height: 120 },
      })
    }

    const raf = () => requestAnimationFrame(measure)
    raf()
    editor.on('transaction', raf)
    editor.on('selectionUpdate', raf)
    window.addEventListener('scroll', raf, true)
    window.addEventListener('resize', raf)
    scrollRoot?.addEventListener('scroll', raf, { passive: true })
    return () => {
      editor.off('transaction', raf)
      editor.off('selectionUpdate', raf)
      window.removeEventListener('scroll', raf, true)
      window.removeEventListener('resize', raf)
      scrollRoot?.removeEventListener('scroll', raf)
    }
  }, [editor, pageRef])

  if (!editor || !geo) return null

  const setWrap = (w: ImageTextWrap) => {
    editor.chain().focus().setImageTextWrap(w).run()
  }

  return (
    <>
      <div
        className="docs-image-wrap-bar"
        style={{
          top: geo.bar.top,
          left: geo.bar.left,
        }}
        role="toolbar"
        aria-label="Image text wrapping"
      >
        {WRAPS.map((w) => (
          <button
            key={w.id}
            type="button"
            className={`docs-image-wrap-btn${geo.wrap === w.id ? ' is-active' : ''}`}
            onClick={() => setWrap(w.id)}
            title={w.label}
          >
            {w.label}
          </button>
        ))}
      </div>
      <div
        className="docs-image-rail"
        style={{
          top: geo.rail.top,
          left: geo.rail.left,
        }}
        role="toolbar"
        aria-label="Image actions"
      >
        <button type="button" className="docs-image-rail__btn" title="Add comment" onClick={onAddComment}>
          <IcCommentAdd />
        </button>
        <button type="button" className="docs-image-rail__btn" title="Emoji reaction" disabled>
          <span aria-hidden>😊</span>
        </button>
        <button type="button" className="docs-image-rail__btn" title="Suggest edits" disabled>
          ✎
        </button>
      </div>
    </>
  )
}
