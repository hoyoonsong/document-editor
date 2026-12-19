import {
  Plugin,
  PluginKey,
  type EditorState,
} from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import {
  AutofillQuotaError,
  requestAutofillCompletion,
  type AutofillQuota,
} from './lib/autofillClient'
import {
  autofillInsertText,
  caretIsInsideWord,
  charsAroundCaret,
  getWordPrefixBefore,
} from './lib/autofillWordGap'

const DEBOUNCE_MS = 450
const MIN_PREFIX_CHARS = 10
const MAX_PREFIX = 1500
const MAX_SUFFIX = 200

export type AutofillPluginMeta =
  | { type: 'set'; suggestion: string; from: number; requestId: number }
  | { type: 'clear' }
  | { type: 'quota_blocked' }

type AutofillState = {
  suggestion: string | null
  from: number
  requestId: number
  quotaBlocked: boolean
}

const autofillKey = new PluginKey<AutofillState>('docxAutofill')

export type CreateDocxAutofillPluginOptions = {
  enabled: boolean
  documentId: string | null
  workspaceTabId: string | null
  getAuthHeaders: () => Promise<Record<string, string>>
  onQuotaUpdate?: (quota: AutofillQuota) => void
  onQuotaExceeded?: (quota: AutofillQuota) => void
  onAccepted?: (acceptedText: string) => void
}

function extractContext(state: EditorState): {
  prefix: string
  suffix: string
  from: number
  ok: boolean
} | null {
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

  // Stay inside the current answer. Later questions are not continuation text.
  const suffixEnd = Math.min($from.end(), from + MAX_SUFFIX)
  const suffix = state.doc.textBetween(from, suffixEnd, '')

  return { prefix, suffix, from, ok: true }
}

export function createDocxAutofillPlugin(
  getOpts: () => CreateDocxAutofillPluginOptions,
): Plugin {
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let abortController: AbortController | null = null
  let nextRequestId = 0
  let lastFetchedPrefix = ''

  const clearDebounce = () => {
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  const abortInflight = () => {
    abortController?.abort()
    abortController = null
  }

  const dispatchMeta = (
    view: import('prosemirror-view').EditorView,
    meta: AutofillPluginMeta,
  ) => {
    view.dispatch(view.state.tr.setMeta(autofillKey, meta))
  }

  const scheduleFetch = (view: import('prosemirror-view').EditorView) => {
    clearDebounce()
    const opts = getOpts()
    if (!opts.enabled || !opts.documentId) return

    const pluginState = autofillKey.getState(view.state)
    if (pluginState?.quotaBlocked) return

    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void runFetch(view)
    }, DEBOUNCE_MS)
  }

  const runFetch = async (view: import('prosemirror-view').EditorView) => {
    const opts = getOpts()
    if (!opts.enabled || !opts.documentId) return
    const pluginState = autofillKey.getState(view.state)
    if (pluginState?.quotaBlocked) return

    const ctx = extractContext(view.state)
    if (!ctx?.ok) return
    if (ctx.prefix === lastFetchedPrefix) return

    abortInflight()
    abortController = new AbortController()
    const requestId = ++nextRequestId
    const signal = abortController.signal

    try {
      const headers = await opts.getAuthHeaders()
      const result = await requestAutofillCompletion({
        documentId: opts.documentId,
        workspaceTabId: opts.workspaceTabId,
        prefix: ctx.prefix,
        suffix: ctx.suffix || undefined,
        headers,
        signal,
      })

      if (signal.aborted) return
      if (requestId !== nextRequestId) return

      const current = extractContext(view.state)
      if (!current || current.from !== ctx.from) return

      lastFetchedPrefix = ctx.prefix
      opts.onQuotaUpdate?.(result.quota)

      if (result.completion) {
        dispatchMeta(view, {
          type: 'set',
          suggestion: result.completion,
          from: ctx.from,
          requestId,
        })
      } else {
        dispatchMeta(view, { type: 'clear' })
      }
    } catch (e) {
      if (signal.aborted) return
      if (e instanceof AutofillQuotaError) {
        opts.onQuotaExceeded?.(e.quota)
        opts.onQuotaUpdate?.(e.quota)
        dispatchMeta(view, { type: 'quota_blocked' })
        return
      }
      if (import.meta.env.DEV) {
        console.warn('[autofill]', e)
      }
      dispatchMeta(view, { type: 'clear' })
    }
  }

  return new Plugin({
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
        const meta = tr.getMeta(autofillKey) as AutofillPluginMeta | undefined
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
        if (tr.docChanged || tr.selectionSet) {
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
    props: {
      decorations(state) {
        const pluginState = autofillKey.getState(state)
        if (!pluginState?.suggestion) return DecorationSet.empty
        const { charBefore, charAfter } = charsAroundCaret(state, pluginState.from)
        if (caretIsInsideWord(charBefore, charAfter)) return DecorationSet.empty

        const decos: Decoration[] = [
          Decoration.widget(
            pluginState.from,
            () => {
              const wrap = document.createElement('span')
              wrap.className = 'docx-autofill-ghost-wrap'
              const span = document.createElement('span')
              span.className = 'docx-autofill-ghost'
              span.textContent = pluginState.suggestion ?? ''
              span.setAttribute('aria-hidden', 'true')
              wrap.appendChild(span)
              return wrap
            },
            { side: 1 },
          ),
        ]

        return DecorationSet.create(state.doc, decos)
      },
      handleKeyDown(view, event) {
        const pluginState = autofillKey.getState(view.state)
        if (!pluginState) return false

        if (event.key === 'Escape' && pluginState.suggestion) {
          event.preventDefault()
          abortInflight()
          clearDebounce()
          dispatchMeta(view, { type: 'clear' })
          return true
        }

        if (
          event.key === 'Tab' &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          pluginState.suggestion
        ) {
          event.preventDefault()
          const text = pluginState.suggestion
          abortInflight()
          clearDebounce()
          dispatchMeta(view, { type: 'clear' })
          const $pos = view.state.doc.resolve(pluginState.from)
          const suffixAfter = view.state.doc.textBetween(
            pluginState.from,
            $pos.end(),
            '',
          )
          const charBefore =
            pluginState.from > 0
              ? view.state.doc.textBetween(pluginState.from - 1, pluginState.from, '')
              : ''
          const wordPrefix = getWordPrefixBefore(view.state, pluginState.from)
          const insertText = autofillInsertText(
            text,
            charBefore,
            wordPrefix,
            suffixAfter,
          )
          view.dispatch(view.state.tr.insertText(insertText, pluginState.from))
          lastFetchedPrefix = ''
          getOpts().onAccepted?.(insertText)
          return true
        }

        if (
          pluginState.suggestion &&
          (event.key.length === 1 ||
            event.key === 'Backspace' ||
            event.key === 'Enter')
        ) {
          abortInflight()
          clearDebounce()
          dispatchMeta(view, { type: 'clear' })
        }

        return false
      },
    },
    view() {
      let wasEnabled = false
      return {
        update(view, prevState) {
          const opts = getOpts()
          const enabled = Boolean(opts.enabled && opts.documentId)
          if (enabled && !wasEnabled) {
            wasEnabled = true
            scheduleFetch(view)
            return
          }
          wasEnabled = enabled
          if (!enabled) return
          if (
            view.state.doc.eq(prevState.doc) &&
            view.state.selection.eq(prevState.selection)
          ) {
            return
          }
          const pluginState = autofillKey.getState(view.state)
          if (pluginState?.suggestion) return
          scheduleFetch(view)
        },
        destroy() {
          clearDebounce()
          abortInflight()
        },
      }
    },
  })
}
