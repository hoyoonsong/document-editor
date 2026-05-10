import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'

const EM = '\u2014'
const EN = '\u2013'
const ARROW = '\u2192'

/** `-->` → arrow; `---` + Space → em dash; `--` + Space → en dash (longest match first). */
export const SmartSubstitutions = Extension.create({
  name: 'smartSubstitutions',

  addProseMirrorPlugins() {
    const key = new PluginKey('smartSubstitutions')
    return [
      new Plugin({
        key,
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

            if (event.key === ' ') {
              const { $from } = view.state.selection
              if (!$from.parent.isTextblock) return false
              const cur = $from.pos
              const lineStart = $from.start()
              const line = view.state.doc.textBetween(lineStart, cur, '')
              if (line.endsWith('---')) {
                event.preventDefault()
                const delFrom = cur - 3
                const tr = view.state.tr.delete(delFrom, cur).insertText(`${EM} `, delFrom)
                view.dispatch(tr)
                return true
              }
              if (line.endsWith('--') && !line.endsWith('---')) {
                event.preventDefault()
                const delFrom = cur - 2
                const tr = view.state.tr.delete(delFrom, cur).insertText(`${EN} `, delFrom)
                view.dispatch(tr)
                return true
              }
              return false
            }

            return false
          },
        },
      }),
    ]
  },
})
