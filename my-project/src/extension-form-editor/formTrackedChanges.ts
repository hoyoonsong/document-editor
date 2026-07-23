/**
 * TipTap tracked-change marks — same visual language as EigenPal DocxEditor
 * (green insertion / red deletion) so form-copilot agent edits feel native.
 */
import { Mark, mergeAttributes } from '@tiptap/core'
import { Extension } from '@tiptap/core'
import Paragraph from '@tiptap/extension-paragraph'

export const FormInsertion = Mark.create({
  name: 'insertion',
  inclusive: false,
  addAttributes() {
    return {
      revisionId: { default: 0 },
      author: { default: 'Assistant' },
    }
  },
  parseHTML() {
    return [{ tag: 'span.docx-insertion' }]
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        class: 'docx-insertion',
        style: 'color:#2e7d32;background:rgba(46,125,50,0.12);text-decoration:underline;text-decoration-style:dashed;text-underline-offset:2px;',
      }),
      0,
    ]
  },
})

export const FormDeletion = Mark.create({
  name: 'deletion',
  inclusive: false,
  addAttributes() {
    return {
      revisionId: { default: 0 },
      author: { default: 'Assistant' },
    }
  },
  parseHTML() {
    return [{ tag: 'span.docx-deletion' }]
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, {
        class: 'docx-deletion',
        style: 'color:#c62828;background:rgba(198,40,40,0.1);text-decoration:line-through;',
      }),
      0,
    ]
  },
})

/** Paragraphs carry stable paraIds for agent tools (same contract as EigenPal). */
export const FormParagraph = Paragraph.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      paraId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-para-id'),
        renderHTML: (attrs) =>
          attrs.paraId ? { 'data-para-id': attrs.paraId } : {},
      },
    }
  },
})

function newParaId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()
  }
  return `P${Date.now().toString(36).toUpperCase()}`
}

/** Ensure every paragraph has a paraId (runs on create + updates). */
export const FormParaIdExtension = Extension.create({
  name: 'formParaId',
  onCreate() {
    ensureParaIds(this.editor)
  },
  onUpdate() {
    ensureParaIds(this.editor)
  },
})

export function ensureParaIds(editor: {
  state: import('@tiptap/pm/state').EditorState
  view: { dispatch: (tr: import('@tiptap/pm/state').Transaction) => void }
}) {
  const { state } = editor
  let tr = state.tr
  let changed = false
  state.doc.descendants((node, pos) => {
    if (node.type.name !== 'paragraph') return
    if (node.attrs.paraId) return
    tr = tr.setNodeMarkup(pos, undefined, {
      ...node.attrs,
      paraId: newParaId(),
    })
    changed = true
  })
  if (changed) editor.view.dispatch(tr)
}

export { newParaId }
