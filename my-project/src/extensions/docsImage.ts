import Image from '@tiptap/extension-image'

export type ImageTextWrap = 'inline' | 'wrap' | 'break' | 'behind' | 'front'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    docsImage: {
      setImageTextWrap: (wrap: ImageTextWrap) => ReturnType
    }
  }
}

/**
 * Image with text-wrap modes (Google Docs–style) + eight resize handles.
 */
export const DocsImage = Image.extend({
  name: 'image',

  addAttributes() {
    return {
      ...this.parent?.(),
      textWrap: {
        default: 'inline',
        parseHTML: (el) => (el.getAttribute('data-text-wrap') as ImageTextWrap) || 'inline',
        renderHTML: (attrs) => {
          const w = attrs.textWrap as ImageTextWrap | undefined
          if (!w || w === 'inline') return {}
          return { 'data-text-wrap': w }
        },
      },
    }
  },

  addCommands() {
    return {
      ...this.parent?.(),
      setImageTextWrap:
        (wrap: ImageTextWrap) =>
        ({ commands }) =>
          commands.updateAttributes(this.name, { textWrap: wrap }),
    }
  },

  addOptions() {
    const parent = this.parent?.()
    if (!parent) {
      throw new Error('DocsImage: parent options missing')
    }
    return {
      ...parent,
      resize: {
        enabled: true,
        directions: [
          'top',
          'right',
          'bottom',
          'left',
          'top-right',
          'top-left',
          'bottom-right',
          'bottom-left',
        ],
        minWidth: 24,
        minHeight: 24,
        alwaysPreserveAspectRatio: false,
      },
    }
  },
})
