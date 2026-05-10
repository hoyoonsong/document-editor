import { wrappingInputRule } from '@tiptap/core'
import { OrderedList } from '@tiptap/extension-list'

import { guardListAutoConvertInputRule } from './listInputRulesGuard'
import { toggleContiguousOrderedList } from './listToolbarCommands'

/**
 * Adds `a.` + Space → alpha ordered list (`<ol type="a">` or `type="A">`).
 */
export const OrderedListWithAlphaInput = OrderedList.extend({
  addInputRules() {
    const parentRules = (this.parent?.() ?? []).map((rule) => guardListAutoConvertInputRule(rule))
    return [
      ...parentRules,
      guardListAutoConvertInputRule(
        wrappingInputRule({
          find: /^a\.\s$/i,
          type: this.type,
          getAttributes: (match) => ({
            type: /^A/.test(match[0]) ? 'A' : 'a',
            start: 1,
          }),
        }),
      ),
    ]
  },

  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      'Mod-Shift-7': () => toggleContiguousOrderedList(this.editor),
    }
  },
})
