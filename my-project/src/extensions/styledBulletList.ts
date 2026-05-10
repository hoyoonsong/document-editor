import { mergeAttributes, wrappingInputRule } from '@tiptap/core'
import { BulletList } from '@tiptap/extension-list'

import { guardListAutoConvertInputRule } from './listInputRulesGuard'
import { toggleContiguousBulletList } from './listToolbarCommands'

/**
 * "- " → em-dash style list; "* " / "+ " → filled disc (Google Docs–style split).
 * Triggers do not run inside listItem so Backspace/exit cannot recreate a dash from literal "- ".
 */
export const StyledBulletList = BulletList.extend({
  name: 'bulletList',

  addAttributes() {
    return {
      variant: {
        default: 'disc',
        parseHTML: (element) =>
          element.getAttribute('data-bullet-variant') || 'disc',
        renderHTML: (attributes) => {
          if (!attributes.variant || attributes.variant === 'disc') {
            return {}
          }
          return { 'data-bullet-variant': attributes.variant }
        },
      },
    }
  },

  renderHTML({ HTMLAttributes, node }) {
    const variant = (node.attrs.variant as string) ?? 'disc'
    return [
      'ul',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        'data-bullet-variant': variant,
        class: `docs-bullet docs-bullet--${variant}`,
      }),
      0,
    ]
  },

  addInputRules() {
    return [
      guardListAutoConvertInputRule(
        wrappingInputRule({
          find: /^\s*([-])\s$/,
          type: this.type,
          getAttributes: () => ({ variant: 'dash' }),
        }),
      ),
      guardListAutoConvertInputRule(
        wrappingInputRule({
          find: /^\s*([*+])\s$/,
          type: this.type,
          getAttributes: () => ({ variant: 'disc' }),
        }),
      ),
    ]
  },

  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      'Mod-Shift-8': () => toggleContiguousBulletList(this.editor),
    }
  },
})
