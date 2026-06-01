import { Plugin } from 'prosemirror-state'
import type { Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { ReplaceStep } from 'prosemirror-transform'
import {
  INTERNAL_CLIPBOARD_TYPE,
  isEditorHtml,
} from '@eigenpal/docx-js-editor'
import { resolvePasteSourceForExternalPaste } from './resolvePasteSourceUrl'
import { pasteSourceLog } from './pasteSourceLog'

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
 */
export function createEditTelemetryPlugin(opts: {
  getDocumentId: () => string | null
  getUserId: () => string | null
  sessionId: string
  nextSeq: () => number
  onOperations: (rows: EditOperationInsert[]) => void
}) {
  const flags: ClipboardFlags = { externalPasteUntil: 0 }
  let flushInFlight = false
  let queuedTransaction: Transaction | null = null

  const runFlushExternalPaste = async (tr: Transaction) => {
    if (!isExternalPasteWindow(flags)) return

    const docId = opts.getDocumentId()
    const uid = opts.getUserId()
    if (!docId || !uid) return

    const insertedText = extractInsertedText(tr)
    if (!insertedText?.trim()) {
      pasteSourceLog('telemetry:flush skipped (no inserted text)', {
        stepCount: tr.steps.length,
      })
      return
    }

    const sourcePageUrl = await resolvePasteSourceForExternalPaste()
    const stepsJson =
      tr.steps.length > 0 ? tr.steps.map((s) => s.toJSON()) : null

    pasteSourceLog('telemetry:flush', {
      sourcePageUrl: sourcePageUrl ?? '(none)',
      previewLen: insertedText.length,
      previewStart: insertedText.slice(0, 80),
    })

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
          insertedTextPreview: insertedText,
          ...(sourcePageUrl ? { sourcePageUrl } : {}),
        },
      },
    ])
  }

  const scheduleFlushExternalPaste = (tr: Transaction) => {
    queuedTransaction = tr
    if (flushInFlight) return
    flushInFlight = true
    void (async () => {
      try {
        while (queuedTransaction) {
          const next = queuedTransaction
          queuedTransaction = null
          await runFlushExternalPaste(next)
        }
      } finally {
        flushInFlight = false
      }
    })()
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

          if (dt.types.includes(INTERNAL_CLIPBOARD_TYPE)) {
            pasteSourceLog('telemetry:paste ignored (internal clipboard type)')
            return false
          }

          const plain = dt.getData('text/plain') ?? ''
          if (isRecentInternalPaste(opts.getDocumentId(), plain)) {
            pasteSourceLog('telemetry:paste ignored (recent in-doc copy)')
            return false
          }

          const html = dt.getData('text/html') ?? ''
          if (isEditorHtml(html)) {
            pasteSourceLog('telemetry:paste ignored (editor html)')
            return false
          }

          flags.externalPasteUntil = Date.now() + 5000
          pasteSourceLog('telemetry:paste → external window open', {
            types: [...dt.types],
            htmlLen: html.length,
          })
          return false
        },
      },
    },
    appendTransaction(transactions) {
      for (const tr of transactions) {
        if (!tr.docChanged) continue
        scheduleFlushExternalPaste(tr)
      }
      return null
    },
  })
}
