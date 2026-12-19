/**
 * TipTap/ProseMirror autofill ghost — same contract as docxAutofillPlugin
 * (requestAutofillCompletion + Tab accept + logAutofillAcceptance via background).
 */
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import {
  caretIsInsideWord,
  charsAroundCaret,
} from '../lib/autofillWordGap'

const DEBOUNCE_MS = 450
const MIN_PREFIX_CHARS = 10
const MAX_PREFIX = 1500
const MAX_SUFFIX = 200

type AutofillMeta =
  | { type: 'set'; suggestion: string; from: number; requestId: number }
  | { type: 'clear' }
  | { type: 'quota_blocked' }

type AutofillState = {
  suggestion: string | null
  from: number
  requestId: number
  quotaBlocked: boolean
}

const autofillKey = new PluginKey<AutofillState>('formCopilotAutofill')

export type FormAutofillOptions = {
  /** Latest document id (cloud). */
  getDocumentId: () => string | null
  /** Admin / account gate — same as web editor `ai_autofill_enabled`. */
  isEnabled?: () => boolean
  /** Ask background to call platform autofill. */
  requestCompletion: (args: {
    documentId: string
    prefix: string
    suffix: string
  }) => Promise<{ completion: string | null; error?: string; quotaBlocked?: boolean }>
  /** Log Tab acceptance to ai_usage_events (platform report). */
  logAcceptance: (args: {
    documentId: string
    acceptedText: string
  }) => Promise<void>
  onHint?: (msg: string | null) => void
}

function extractContext(state: import('@tiptap/pm/state').EditorState) {
  const { selection } = state
  if (!selection.empty) return null
  const { $from } = selection
  if (!$from.parent.isTextblock) return null

  const from = $from.pos
  const prefixStart = Math.max(0, from - MAX_PREFIX)
  const prefix = state.doc.textBetween(prefixStart, from, '\n')
  const lineStart = $from.start()
  const linePrefix = state.doc.textBetween(lineStart, from, '')

  if (linePrefix.trim().length < MIN_PREFIX_CHARS) return null

  const { charBefore, charAfter } = charsAroundCaret(state, from)
  if (caretIsInsideWord(charBefore, charAfter)) return null

  const suffixEnd = Math.min($from.end(), from + MAX_SUFFIX)
  const suffix = state.doc.textBetween(from, suffixEnd, '')

  return { prefix, suffix, from }
}

export const FormAutofillExtension = Extension.create<FormAutofillOptions>({
  name: 'formCopilotAutofill',

  addOptions() {
    return {
      getDocumentId: () => null,
      isEnabled: () => true,
      requestCompletion: async () => ({ completion: null }),
      logAcceptance: async () => {},
      onHint: () => {},
    }
  },

  addProseMirrorPlugins() {
    const opts = () => this.options
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    let nextRequestId = 0
    let lastFetchedPrefix = ''
    let inflight = 0

    const clearDebounce = () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer)
        debounceTimer = null
      }
    }

    return [
      new Plugin({
        key: autofillKey,
        state: {
          init(): AutofillState {
            return {
              suggestion: null,
              from: 0,
              requestId: 0,
              quotaBlocked: false,
            }
          },
          apply(tr, value): AutofillState {
            const meta = tr.getMeta(autofillKey) as AutofillMeta | undefined
            if (meta?.type === 'set') {
              return {
                suggestion: meta.suggestion,
                from: meta.from,
                requestId: meta.requestId,
                quotaBlocked: false,
              }
            }
            if (meta?.type === 'quota_blocked') {
              return {
                suggestion: null,
                from: 0,
                requestId: value.requestId,
                quotaBlocked: true,
              }
            }
            if (meta?.type === 'clear') {
              return {
                suggestion: null,
                from: 0,
                requestId: value.requestId,
                quotaBlocked: value.quotaBlocked,
              }
            }
            if (
              tr.docChanged ||
              tr.selectionSet ||
              tr.getMeta('formCopilotNudge') ||
              tr.getMeta('formCopilotAutofillNudge')
            ) {
              return {
                suggestion: null,
                from: 0,
                requestId: value.requestId,
                quotaBlocked: value.quotaBlocked,
              }
            }
            return value
          },
        },
        view(view) {
          const schedule = () => {
            clearDebounce()
            const o = opts()
            if (o.isEnabled && !o.isEnabled()) return
            const documentId = o.getDocumentId()
            if (!documentId) return
            const st = autofillKey.getState(view.state)
            if (st?.quotaBlocked) return

            debounceTimer = setTimeout(() => {
              debounceTimer = null
              void (async () => {
                if (o.isEnabled && !o.isEnabled()) return
                const ctx = extractContext(view.state)
                if (!ctx) return
                if (ctx.prefix === lastFetchedPrefix) return
                const id = o.getDocumentId()
                if (!id) return

                const requestId = ++nextRequestId
                const mine = ++inflight
                try {
                  const result = await o.requestCompletion({
                    documentId: id,
                    prefix: ctx.prefix,
                    suffix: ctx.suffix,
                  })
                  if (mine !== inflight) return
                  if (requestId !== nextRequestId) return
                  const current = extractContext(view.state)
                  if (!current || current.from !== ctx.from) return

                  lastFetchedPrefix = ctx.prefix
                  if (result.error) {
                    view.dispatch(
                      view.state.tr.setMeta(autofillKey, { type: 'clear' }),
                    )
                    return
                  }
                  if (result.quotaBlocked) {
                    o.onHint?.('Auto complete quota reached')
                    view.dispatch(
                      view.state.tr.setMeta(autofillKey, { type: 'quota_blocked' }),
                    )
                    return
                  }
                  if (result.completion) {
                    o.onHint?.(null)
                    view.dispatch(
                      view.state.tr.setMeta(autofillKey, {
                        type: 'set',
                        suggestion: result.completion,
                        from: ctx.from,
                        requestId,
                      }),
                    )
                  } else {
                    view.dispatch(
                      view.state.tr.setMeta(autofillKey, { type: 'clear' }),
                    )
                  }
                } catch {
                  if (mine !== inflight) return
                  lastFetchedPrefix = ctx.prefix
                  view.dispatch(
                    view.state.tr.setMeta(autofillKey, { type: 'clear' }),
                  )
                }
              })()
            }, DEBOUNCE_MS)
          }

          schedule()

          return {
            update(v, prev) {
              const pluginState = autofillKey.getState(v.state)
              if (pluginState?.suggestion || pluginState?.quotaBlocked) return
              const samePlace =
                v.state.doc.eq(prev.doc) && v.state.selection.eq(prev.selection)
              if (samePlace && lastFetchedPrefix) return
              schedule()
            },
            destroy() {
              clearDebounce()
            },
          }
        },
        props: {
          decorations(state) {
            const pluginState = autofillKey.getState(state)
            if (!pluginState?.suggestion) return DecorationSet.empty
            const { charBefore, charAfter } = charsAroundCaret(
              state,
              pluginState.from,
            )
            if (caretIsInsideWord(charBefore, charAfter)) {
              return DecorationSet.empty
            }
            return DecorationSet.create(state.doc, [
              Decoration.widget(
                pluginState.from,
                () => {
                  const wrap = document.createElement('span')
                  wrap.className = 'joc-autofill-ghost-wrap'
                  const span = document.createElement('span')
                  span.className = 'joc-autofill-ghost'
                  span.textContent = pluginState.suggestion ?? ''
                  span.setAttribute('aria-hidden', 'true')
                  wrap.appendChild(span)
                  return wrap
                },
                { side: 1 },
              ),
            ])
          },
          handleKeyDown(view, event) {
            const pluginState = autofillKey.getState(view.state)
            if (!pluginState) return false

            if (event.key === 'Escape' && pluginState.suggestion) {
              event.preventDefault()
              clearDebounce()
              view.dispatch(view.state.tr.setMeta(autofillKey, { type: 'clear' }))
              return true
            }

            if (
              event.key === 'Tab' &&
              !event.shiftKey &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.altKey &&
              pluginState.suggestion
            ) {
              event.preventDefault()
              const text = pluginState.suggestion
              clearDebounce()
              view.dispatch(view.state.tr.setMeta(autofillKey, { type: 'clear' }))
              const { tr } = view.state
              tr.insertText(text, pluginState.from)
              view.dispatch(tr)
              const id = opts().getDocumentId()
              if (id) void opts().logAcceptance({ documentId: id, acceptedText: text })
              opts().onHint?.('Auto complete accepted')
              window.setTimeout(() => opts().onHint?.(null), 2000)
              return true
            }
            return false
          },
        },
      }),
    ]
  },
})
