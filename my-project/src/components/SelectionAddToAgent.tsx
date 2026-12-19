import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { DocxEditorRef } from '@eigenpal/docx-js-editor'

type Props = {
  editorRef: React.RefObject<DocxEditorRef | null>
  enabled: boolean
  agentEnabled: boolean
  onAdd: (text: string) => void
}

type ToolbarPos = {
  text: string
  top: number
  left: number
  place: 'above' | 'below'
}

const TOOLBAR_H = 36
const GAP = 8

function selectedTextFromEditor(
  editorRef: React.RefObject<DocxEditorRef | null>,
): string {
  return editorRef.current?.getSelectionInfo?.()?.selectedText?.trim() ?? ''
}

function selectionOverlayBox(): DOMRect | null {
  const rects = document.querySelectorAll<HTMLElement>(
    '[data-testid^="selection-rect-"]',
  )
  if (rects.length === 0) return null

  let top = Infinity
  let left = Infinity
  let right = -Infinity
  let bottom = -Infinity
  rects.forEach((el) => {
    const box = el.getBoundingClientRect()
    if (box.width === 0 && box.height === 0) return
    top = Math.min(top, box.top)
    left = Math.min(left, box.left)
    right = Math.max(right, box.right)
    bottom = Math.max(bottom, box.bottom)
  })
  if (!Number.isFinite(top) || right <= left) return null
  return new DOMRect(left, top, right - left, bottom - top)
}

function findFloatingCommentButton(): HTMLButtonElement | null {
  const buttons = document.querySelectorAll('button')
  for (const btn of buttons) {
    const style = btn.style
    if (
      style.position === 'absolute' &&
      style.width === '28px' &&
      style.height === '28px' &&
      style.zIndex === '50' &&
      style.border.includes('26, 115, 232')
    ) {
      return btn
    }
  }
  return null
}

function setFloatingCommentHidden(hidden: boolean) {
  const btn = findFloatingCommentButton()
  if (btn) btn.style.visibility = hidden ? 'hidden' : ''
}

function startDocumentComment(): boolean {
  const btn = findFloatingCommentButton()
  if (!btn) return false
  btn.dispatchEvent(
    new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }),
  )
  return true
}

export function SelectionAddToAgent({
  editorRef,
  enabled,
  agentEnabled,
  onAdd,
}: Props) {
  const [toolbar, setToolbar] = useState<ToolbarPos | null>(null)
  const barRef = useRef<HTMLDivElement>(null)

  const refresh = useCallback(() => {
    if (!enabled) {
      setToolbar(null)
      setFloatingCommentHidden(false)
      return
    }

    const selected = selectedTextFromEditor(editorRef)
    const view = editorRef.current?.getEditorRef?.()?.getView?.()
    if (!selected || !view || view.state.selection.empty) {
      setToolbar(null)
      setFloatingCommentHidden(false)
      return
    }

    const box = selectionOverlayBox()
    if (!box) return

    const barW = barRef.current?.offsetWidth || (agentEnabled ? 148 : 92)
    let place: 'above' | 'below' = 'above'
    let top = box.top - TOOLBAR_H - GAP
    if (top < 8) {
      place = 'below'
      top = box.bottom + GAP
    }

    let left = box.left + box.width / 2 - barW / 2
    left = Math.max(8, Math.min(left, window.innerWidth - barW - 8))

    setToolbar({ text: selected, top, left, place })
    setFloatingCommentHidden(true)
  }, [agentEnabled, editorRef, enabled])

  useEffect(() => {
    if (!enabled) {
      setToolbar(null)
      setFloatingCommentHidden(false)
      return
    }

    const onMouseUp = () => {
      requestAnimationFrame(() => {
        refresh()
        requestAnimationFrame(refresh)
      })
    }
    const onScroll = () => requestAnimationFrame(refresh)
    document.addEventListener('mouseup', onMouseUp)
    document.addEventListener('keyup', onMouseUp)
    window.addEventListener('resize', onScroll)
    window.addEventListener('scroll', onScroll, true)

    let unsub: (() => void) | undefined
    let tries = 0
    let bindTimer = 0
    let cancelled = false
    const bindSelection = () => {
      if (cancelled) return
      unsub = editorRef.current?.onSelectionChange?.(() => {
        requestAnimationFrame(refresh)
      })
      if (!unsub && tries < 20) {
        tries += 1
        bindTimer = window.setTimeout(bindSelection, 150)
      }
    }
    bindSelection()

    return () => {
      cancelled = true
      window.clearTimeout(bindTimer)
      document.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('keyup', onMouseUp)
      window.removeEventListener('resize', onScroll)
      window.removeEventListener('scroll', onScroll, true)
      unsub?.()
      setFloatingCommentHidden(false)
    }
  }, [enabled, refresh, editorRef])

  useLayoutEffect(() => {
    if (!toolbar || !barRef.current) return
    const box = selectionOverlayBox()
    if (!box) return
    const barW = barRef.current.offsetWidth
    const left = Math.max(
      8,
      Math.min(box.left + box.width / 2 - barW / 2, window.innerWidth - barW - 8),
    )
    if (Math.abs(left - toolbar.left) > 1) {
      setToolbar((prev) => (prev ? { ...prev, left } : prev))
    }
  }, [toolbar])

  if (!toolbar || !enabled) return null

  return createPortal(
    <div
      ref={barRef}
      className={`doc-sel-toolbar doc-sel-toolbar--${toolbar.place}`}
      style={{ top: toolbar.top, left: toolbar.left }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        type="button"
        className="doc-sel-toolbar__btn"
        onClick={() => {
          if (!startDocumentComment()) {
            requestAnimationFrame(() => {
              startDocumentComment()
            })
          }
          setToolbar(null)
        }}
      >
        Comment
      </button>
      {agentEnabled ? (
        <>
          <span className="doc-sel-toolbar__sep" />
          <button
            type="button"
            className="doc-sel-toolbar__btn"
            onClick={() => {
              onAdd(toolbar.text)
              setToolbar(null)
              setFloatingCommentHidden(false)
            }}
          >
            Agent
          </button>
        </>
      ) : null}
    </div>,
    document.body,
  )
}
