import { Plugin } from 'prosemirror-state'
import type { Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { ReplaceStep } from 'prosemirror-transform'
import {
  INTERNAL_CLIPBOARD_TYPE,
  isEditorHtml,
} from '@eigenpal/docx-js-editor'

/** Only external (non–in-doc) pastes are stored in `document_flagged_events`. */
export type EditOrigin = 'external_paste'

export type EditOperationInsert = {
  document_id: string
  user_id: string
  session_id: string
  seq: number
  origin: EditOrigin
  steps_json: unknown[] | null
  meta: Record<string, unknown> | null
}

type ClipboardFlags = {
  /** Monotonic deadline (ms); while `Date.now() < externalPasteUntil`, next doc-changing tr is treated as external paste. */
  externalPasteUntil: number
}

const INTERNAL_COPY_KEY = 'doc-editor-internal-copy-v1'
const INTERNAL_COPY_TTL_MS = 10 * 60 * 1000

type InternalCopyMarker = {
  documentId: string
  text: string
  at: number
}

function normalizeClipboardText(s: string): string {
  return s.replace(/\r\n?/g, '\n').trim()
}

function rememberInternalCopy(view: EditorView, documentId: string | null) {
  if (!documentId) return
  const { from, to } = view.state.selection
  if (from === to) return
  const text = normalizeClipboardText(view.state.doc.textBetween(from, to, '\n', ' '))
  if (!text) return
  const marker: InternalCopyMarker = { documentId, text, at: Date.now() }
  try {
    window.localStorage.setItem(INTERNAL_COPY_KEY, JSON.stringify(marker))
  } catch {
    /* ignore */
  }
}

function isRecentInternalPaste(documentId: string | null, plainText: string): boolean {
  if (!documentId) return false
  try {
    const raw = window.localStorage.getItem(INTERNAL_COPY_KEY)
    if (!raw) return false
    const marker = JSON.parse(raw) as Partial<InternalCopyMarker>
    if (marker.documentId !== documentId || typeof marker.text !== 'string') return false
    if (typeof marker.at !== 'number' || Date.now() - marker.at > INTERNAL_COPY_TTL_MS)
      return false
    return marker.text === normalizeClipboardText(plainText)
  } catch {
    return false
  }
}

function extractInsertedText(tr: Transaction): string | null {
  const chunks: string[] = []
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i]
    if (step instanceof ReplaceStep) {
      const slice = step.slice
      if (!slice || slice.size === 0) continue
      const t = slice.content.textBetween(0, slice.content.size, '\n', ' ')
      if (t) chunks.push(t)
    }
  }
  const s = chunks.join('\n').trim()
  if (!s) return null
  return s
}

function isExternalPasteWindow(flags: ClipboardFlags): boolean {
  return Date.now() < flags.externalPasteUntil
}

/**
 * Logs external paste only; caller batches into document_flagged_events.
 * Typed body JSON is synced separately to documents.doc_body_json.
 */
export function createEditTelemetryPlugin(opts: {
  getDocumentId: () => string | null
  getUserId: () => string | null
  sessionId: string
  nextSeq: () => number
  onOperations: (rows: EditOperationInsert[]) => void
}) {
  const flags: ClipboardFlags = { externalPasteUntil: 0 }

  const flushExternalPaste = (tr: Transaction) => {
    if (!isExternalPasteWindow(flags)) return

    const docId = opts.getDocumentId()
    const uid = opts.getUserId()
    if (!docId || !uid) return

    const insertedText = extractInsertedText(tr)

    const stepsJson =
      tr.steps.length > 0 ? tr.steps.map((s) => s.toJSON()) : null

    opts.onOperations([
      {
        document_id: docId,
        user_id: uid,
        session_id: opts.sessionId,
        seq: opts.nextSeq(),
        origin: 'external_paste',
        steps_json: stepsJson,
        meta: {
          stepCount: tr.steps.length,
          docChanged: tr.docChanged,
          // Despite the historical name, this is intentionally the full text.
          // The report needs exact paste evidence to highlight the whole range.
          insertedTextPreview: insertedText ?? undefined,
        },
      },
    ])
  }

  return new Plugin({
    props: {
      handleDOMEvents: {
        copy: (view: EditorView) => {
          rememberInternalCopy(view, opts.getDocumentId())
          return false
        },
        cut: (view: EditorView) => {
          rememberInternalCopy(view, opts.getDocumentId())
          return false
        },
        paste: (_view: EditorView, event: Event) => {
          const e = event as ClipboardEvent
          const dt = e.clipboardData
          if (!dt) return false

          if (dt.types.includes(INTERNAL_CLIPBOARD_TYPE)) return false

          const plain = dt.getData('text/plain') ?? ''
          if (isRecentInternalPaste(opts.getDocumentId(), plain)) return false

          const html = dt.getData('text/html') ?? ''
          if (isEditorHtml(html)) return false

          flags.externalPasteUntil = Date.now() + 1200
          return false
        },
      },
    },
    appendTransaction(transactions) {
      for (const tr of transactions) {
        if (!tr.docChanged) continue
        flushExternalPaste(tr)
      }
      return null
    },
  })
}
