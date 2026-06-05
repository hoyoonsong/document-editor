import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { DocxEditorRef } from '@eigenpal/docx-js-editor'

type Props = {
  editorRef: React.RefObject<DocxEditorRef | null>
  enabled: boolean
  onAdd: (text: string) => void
}

type ChipState = {
  text: string
  top: number
  left: number
}

export function SelectionAddToAgent({ editorRef, enabled, onAdd }: Props) {
  const [chip, setChip] = useState<ChipState | null>(null)

  const refresh = useCallback(() => {
    if (!enabled) {
      setChip(null)
      return
    }

    const info = editorRef.current?.getSelectionInfo?.()
    const selected = info?.selectedText?.trim() ?? ''
    if (!selected) {
      setChip(null)
      return
    }

    const view = editorRef.current?.getEditorRef?.()?.getView?.()
    if (!view || view.state.selection.empty) {
      setChip(null)
      return
    }

    const { to } = view.state.selection
    const coords = view.coordsAtPos(to)
    const host =
      (view.dom.closest('.paged-editor__viewport') as HTMLElement | null) ??
      view.dom

    const hostRect = host.getBoundingClientRect()
    const left = Math.min(
      hostRect.right - 120,
      Math.max(hostRect.left + 8, coords.left),
    )

    setChip({
      text: selected,
      top: coords.bottom + 6,
      left,
    })
  }, [editorRef, enabled])

  useEffect(() => {
    if (!enabled) {
      setChip(null)
      return
    }

    const onMouseUp = () => requestAnimationFrame(refresh)
    document.addEventListener('mouseup', onMouseUp)
    document.addEventListener('keyup', onMouseUp)

    const unsub = editorRef.current?.onSelectionChange?.(() => {
      requestAnimationFrame(refresh)
    })

    return () => {
      document.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('keyup', onMouseUp)
      unsub?.()
    }
  }, [enabled, refresh, editorRef])

  if (!chip || !enabled) return null

  return createPortal(
    <button
      type="button"
      className="selection-add-to-agent"
      style={{ top: chip.top, left: chip.left }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onAdd(chip.text)
        setChip(null)
      }}
    >
      Add to agent
    </button>,
    document.body,
  )
}
