import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'

import { LIST_CLEANUP_META } from './listMeta'

/**
 * Paragraph text that is only a list trigger (never real prose). Stripped only when LIST_CLEANUP_META ran.
 */
function isArtifactOnlyParagraphText(text: string): boolean {
  return /^[-*+•]\s*$/.test(text) || /^\u2022\s*$/.test(text)
}

/**
 * After list cleanup, remove leftover literal trigger characters so dash/bullet input rules cannot re-fire.
 */
export const ListNormalization = Extension.create({
  name: 'listNormalization',

  addProseMirrorPlugins() {
    const key = new PluginKey('listNormalization')
    return [
      new Plugin({
        key,
        appendTransaction(trs, _oldState, newState) {
          if (!trs.some((t) => t.getMeta(LIST_CLEANUP_META))) return null

          const ranges: { from: number; to: number }[] = []
          newState.doc.descendants((node, pos) => {
            if (node.type.name !== 'paragraph' || node.content.size === 0) return
            const text = node.textContent
            if (!isArtifactOnlyParagraphText(text)) return
            ranges.push({ from: pos + 1, to: pos + 1 + node.content.size })
          })
          if (!ranges.length) return null

          ranges.sort((a, b) => b.from - a.from)
          let tr = newState.tr
          for (const r of ranges) {
            tr = tr.delete(r.from, r.to)
          }
          return tr
        },
      }),
    ]
  },
})
