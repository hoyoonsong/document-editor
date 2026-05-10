import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'

/**
 * After indent (Tab), nested bullet lists default to `disc`. If the parent list is
 * `variant: dash`, force nested bulletLists to stay dash (Google Docs behavior).
 */
export const DashListInherit = Extension.create({
  name: 'dashListInherit',

  addProseMirrorPlugins() {
    const pluginKey = new PluginKey('dashListInherit')
    return [
      new Plugin({
        key: pluginKey,
        appendTransaction: (_trs, _oldState, newState) => {
          let tr = newState.tr
          const { doc } = newState
          doc.descendants((node, pos) => {
            if (node.type.name !== 'bulletList') return
            if (node.attrs.variant === 'dash') return
            const $inner = doc.resolve(pos + 1)
            for (let d = $inner.depth; d > 0; d--) {
              const anc = $inner.node(d)
              if (anc.type.name === 'bulletList' && anc.attrs.variant === 'dash') {
                tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, variant: 'dash' })
                break
              }
            }
          })
          return tr.steps.length ? tr : null
        },
      }),
    ]
  },
})
