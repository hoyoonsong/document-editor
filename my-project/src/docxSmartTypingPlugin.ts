/**
 * Markdown-ish typing shortcuts for @eigenpal/docx-js-editor (ProseMirror).
 * Uses the same command bundle as the built-in toolbar (toggleBulletList / toggleNumberedList).
 */
import {
  Plugin,
  PluginKey,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state'
import { k as docxCommandRegistry } from 'docx-editor-commands'

const EM = '\u2014'
const EN = '\u2013'
const ARROW = '\u2192'

type Cmd = (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean

let cachedBullet: Cmd | null = null
let cachedNumbered: Cmd | null = null

function listCommands(): { bullet: Cmd; numbered: Cmd } {
  if (!cachedBullet || !cachedNumbered) {
    const ze = docxCommandRegistry.getCommands()
    cachedBullet = ze.toggleBulletList()
    cachedNumbered = ze.toggleNumberedList()
  }
  return { bullet: cachedBullet!, numbered: cachedNumbered! }
}

export function createDocxSmartTypingPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('docxSmartTyping'),
    props: {
      handleKeyDown(view, event) {
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
          return false
        }

        if (event.key === '>') {
          const { $from } = view.state.selection
          if (!$from.parent.isTextblock) return false
          const cur = $from.pos
          const lineStart = $from.start()
          const prefix2 = view.state.doc.textBetween(Math.max(lineStart, cur - 2), cur, '')
          if (prefix2 === '--') {
            event.preventDefault()
            view.dispatch(view.state.tr.delete(cur - 2, cur).insertText(ARROW, cur - 2))
            return true
          }
          const prefix1 = view.state.doc.textBetween(Math.max(lineStart, cur - 1), cur, '')
          if (prefix1 === '-') {
            const beforeDash =
              cur >= 2 ? view.state.doc.textBetween(Math.max(lineStart, cur - 2), cur - 1, '') : ''
            if (beforeDash !== '-') {
              event.preventDefault()
              view.dispatch(view.state.tr.delete(cur - 1, cur).insertText(ARROW, cur - 1))
              return true
            }
          }
          return false
        }

        if (event.key !== ' ') return false

        const { $from } = view.state.selection
        if (!$from.parent.isTextblock) return false
        const cur = $from.pos
        const lineStart = $from.start()
        const line = view.state.doc.textBetween(lineStart, cur, '')

        if (line.endsWith('---')) {
          event.preventDefault()
          const delFrom = cur - 3
          view.dispatch(view.state.tr.delete(delFrom, cur).insertText(`${EM} `, delFrom))
          return true
        }
        if (line.endsWith('--') && !line.endsWith('---')) {
          event.preventDefault()
          const delFrom = cur - 2
          view.dispatch(view.state.tr.delete(delFrom, cur).insertText(`${EN} `, delFrom))
          return true
        }

        const { bullet, numbered } = listCommands()

        if (/^\s*[*+-]$/.test(line)) {
          event.preventDefault()
          view.dispatch(view.state.tr.delete(lineStart, cur))
          bullet(view.state, view.dispatch)
          return true
        }

        if (/^\s*\d+\.$/.test(line)) {
          event.preventDefault()
          view.dispatch(view.state.tr.delete(lineStart, cur))
          numbered(view.state, view.dispatch)
          return true
        }

        return false
      },
    },
  })
}
