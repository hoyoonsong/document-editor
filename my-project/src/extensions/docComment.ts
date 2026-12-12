import { Mark, mergeAttributes, type CommandProps } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import { Transaction } from '@tiptap/pm/state'
import { sanitizeFormReplies, type FormCommentReply } from '../lib/formDocBody'

function applyCommentAttrUpdate(
  doc: PmNode,
  id: string,
  mut: (attrs: Record<string, unknown>) => Record<string, unknown>,
  tr: Transaction,
) {
  let changed = false
  doc.descendants((node, pos) => {
    if (!node.isText) return
    const mark = node.marks.find((m) => m.type.name === 'docComment' && String(m.attrs.id) === id)
    if (!mark) return
    const next = mark.type.create(mut({ ...mark.attrs }) as Record<string, unknown>)
    tr.removeMark(pos, pos + node.nodeSize, mark)
    tr.addMark(pos, pos + node.nodeSize, next)
    changed = true
  })
  return changed
}

/**
 * Local comment highlight (collaboration-ready IDs).
 */
export const DocComment = Mark.create({
  name: 'docComment',

  /** Several comments may cover the same characters. */
  excludes: '',

  inclusive: true,

  addOptions() {
    return {
      HTMLAttributes: {},
    }
  },

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-doc-comment-id'),
        renderHTML: (attrs) =>
          attrs.id ? { 'data-doc-comment-id': attrs.id } : {},
      },
      text: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-doc-comment-text') ?? '',
        renderHTML: (attrs) =>
          attrs.text ? { 'data-doc-comment-text': attrs.text } : {},
      },
      resolved: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-doc-comment-resolved') === 'true',
        renderHTML: (attrs) =>
          attrs.resolved ? { 'data-doc-comment-resolved': 'true' } : {},
      },
      updatedAt: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-doc-comment-updated') ?? null,
        renderHTML: (attrs) =>
          attrs.updatedAt ? { 'data-doc-comment-updated': String(attrs.updatedAt) } : {},
      },
      author: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-doc-comment-author') ?? '',
        renderHTML: (attrs) =>
          attrs.author ? { 'data-doc-comment-author': String(attrs.author) } : {},
      },
      replies: {
        default: null,
        parseHTML: (el) => {
          const list = sanitizeFormReplies(el.getAttribute('data-doc-comment-replies'))
          return list.length ? list : null
        },
        renderHTML: (attrs) => {
          const list = sanitizeFormReplies(attrs.replies)
          if (!list.length) return {}
          return { 'data-doc-comment-replies': JSON.stringify(list) }
        },
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-doc-comment-id]' }]
  },

  renderHTML({ HTMLAttributes, mark }) {
    const resolved = mark.attrs.resolved === true
    return [
      'span',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        class: resolved ? 'docs-comment-range docs-comment-range--resolved' : 'docs-comment-range',
      }),
      0,
    ]
  },

  addCommands() {
    return {
      setDocCommentResolved:
        (id: string, resolved: boolean) =>
        ({ tr, state, dispatch }: CommandProps) => {
          const ok = applyCommentAttrUpdate(
            state.doc,
            id,
            (a) => ({
              ...a,
              resolved,
              updatedAt: new Date().toISOString(),
            }),
            tr,
          )
          if (!ok) return false
          dispatch?.(tr)
          return true
        },
      updateDocCommentText:
        (id: string, text: string) =>
        ({ tr, state, dispatch }: CommandProps) => {
          const ok = applyCommentAttrUpdate(
            state.doc,
            id,
            (a) => ({
              ...a,
              text,
              updatedAt: new Date().toISOString(),
            }),
            tr,
          )
          if (!ok) return false
          dispatch?.(tr)
          return true
        },
      appendDocCommentReply:
        (id: string, reply: FormCommentReply) =>
        ({ tr, state, dispatch }: CommandProps) => {
          const clean = sanitizeFormReplies([reply])[0]
          if (!clean) return false
          const ok = applyCommentAttrUpdate(
            state.doc,
            id,
            (a) => ({
              ...a,
              replies: [...sanitizeFormReplies(a.replies), clean],
            }),
            tr,
          )
          if (!ok) return false
          dispatch?.(tr)
          return true
        },
      deleteDocCommentReply:
        (id: string, replyId: string) =>
        ({ tr, state, dispatch }: CommandProps) => {
          const ok = applyCommentAttrUpdate(
            state.doc,
            id,
            (a) => ({
              ...a,
              replies: sanitizeFormReplies(a.replies).filter((r) => r.id !== replyId),
            }),
            tr,
          )
          if (!ok) return false
          dispatch?.(tr)
          return true
        },
    // TipTap `Mark` config typings only accept `Partial<RawCommands>`; these match runtime `CommandSpec`s.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- upstream RawCommands is not exported for casts
    } as any
  },
})
