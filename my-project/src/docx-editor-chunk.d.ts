declare module 'docx-editor-commands' {
  import type { EditorState, Transaction } from '@tiptap/pm/state'

  type DocCommand = (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean

  /** Bundled command registry (`getCommands()` in docx-js-editor). */
  export const k: {
    getCommands(): {
      toggleBulletList(): DocCommand
      toggleNumberedList(): DocCommand
    }
  }
}
