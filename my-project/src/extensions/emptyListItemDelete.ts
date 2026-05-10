import { isAtEndOfNode, isAtStartOfNode } from '@tiptap/core'
import { Fragment, type Node as PMNode, type Schema } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { liftListItem } from 'prosemirror-schema-list'
import type { EditorView } from '@tiptap/pm/view'

import { markListCleanup } from './listMeta'

const LIST_WRAPPERS = new Set(['bulletList', 'orderedList'])

type ListItemCtx = {
  list: PMNode
  listPos: number
  itemIndex: number
  listItemDepth: number
}

/** Same structural anchor as {@link emptyListTextblockContext} but allows paragraph text (“- ” trigger leftovers). */
function bulletListParagraphRowContext(state: EditorState): ListItemCtx | null {
  const { $from, empty } = state.selection
  if (!empty) return null
  const parent = $from.parent
  if (!parent.isTextblock) return null

  let listItemDepth = -1
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'listItem') {
      listItemDepth = d
      break
    }
  }
  if (listItemDepth < 0) return null

  if ($from.depth !== listItemDepth + 1) return null

  const listDepth = listItemDepth - 1
  if (listDepth < 1) return null
  const list = $from.node(listDepth)
  if (!LIST_WRAPPERS.has(list.type.name)) return null

  return {
    list,
    listPos: $from.before(listDepth),
    itemIndex: $from.index(listDepth),
    listItemDepth,
  }
}

function emptyListTextblockContext(state: EditorState): ListItemCtx | null {
  const ctx = bulletListParagraphRowContext(state)
  if (!ctx) return null
  if (state.selection.$from.parent.content.size > 0) return null
  return ctx
}

function isBareListGlyphParagraph(parent: PMNode): boolean {
  if (!parent.isTextblock) return false
  const t = parent.textContent
  return /^[-*+•]\s*$/.test(t) || /^\u2022\s*$/.test(t)
}

/** Map follow-up steps computed from intermediate state onto an open transaction (`dest`). */
function appendMappedStepsFromFollow(dest: Transaction, follow: Transaction): boolean {
  for (let i = 0; i < follow.steps.length; i++) {
    const mapped = follow.steps[i].map(dest.mapping)
    if (!mapped) return false
    dest.step(mapped)
  }
  return true
}

function isNestedList(ctx: ListItemCtx, state: EditorState) {
  const inner = state.doc.resolve(ctx.listPos + 1)
  const parentOfList = inner.node(inner.depth - 1)
  return parentOfList.type.name === 'listItem'
}

function runLiftListItem(state: EditorState, schema: Schema): Transaction | null {
  const li = schema.nodes.listItem
  if (!li) return null
  let tr: Transaction | undefined
  const ran = liftListItem(li)(state, (t) => {
    tr = t
  })
  if (!ran || !tr) return null
  return tr
}

/** Remove a single empty list item between siblings (continuity preserved in one list). */
function removeEmptyListItem(state: EditorState, listItemDepth: number): Transaction | null {
  const $from = state.selection.$from
  const delFrom = $from.before(listItemDepth)
  const delTo = $from.after(listItemDepth)
  const tr = state.tr.delete(delFrom, delTo)
  markListCleanup(tr)
  const $near = tr.doc.resolve(Math.min(Math.max(1, delFrom + 1), tr.doc.content.size - 1))
  tr.setSelection(TextSelection.near($near, 1))
  return tr
}

/**
 * Top-level empty list row → plain paragraph (split list). Matches Google “exit list” for level 0.
 * Only safe when the list item is a single empty paragraph (no nested lists/blocks under it).
 */
function emptyListItemToParagraph(state: EditorState, ctx: ListItemCtx): Transaction | null {
  const li = state.doc.resolve(state.selection.from).node(ctx.listItemDepth)
  if (li.childCount !== 1) return null

  const { schema } = state
  const { list, listPos, itemIndex } = ctx
  const p = schema.nodes.paragraph.create()
  const listType = list.type
  const listAttrs = list.attrs

  const left: PMNode[] = []
  for (let i = 0; i < itemIndex; i++) left.push(list.child(i))
  const right: PMNode[] = []
  for (let i = itemIndex + 1; i < list.childCount; i++) right.push(list.child(i))

  const parts: PMNode[] = []
  if (left.length) parts.push(listType.create(listAttrs, Fragment.from(left)))
  parts.push(p)
  if (right.length) parts.push(listType.create(listAttrs, Fragment.from(right)))

  const frag = Fragment.from(parts)
  const tr = state.tr.replaceWith(listPos, listPos + list.nodeSize, frag)
  markListCleanup(tr)

  let scan = listPos
  for (const part of parts) {
    if (part.type.name === 'paragraph' && part.content.size === 0) {
      const inner = Math.min(scan + 1, tr.doc.content.size - 1)
      tr.setSelection(TextSelection.create(tr.doc, inner))
      return tr
    }
    scan += part.nodeSize
  }
  return null
}

/**
 * Backspace/delete/enter semantics on a **vacant** list row paragraph (already empty body),
 * reused after stripping a stray “- ” trigger from the paragraph in one undo step.
 */
function vacantBulletRowContinuation(
  state: EditorState,
  ctx: ListItemCtx,
  isEnter: boolean,
  isBackspace: boolean,
  isDelete: boolean,
): Transaction | null {
  const li = state.selection.$from.node(ctx.listItemDepth)

  if (li.childCount > 1) {
    const tr = runLiftListItem(state, state.schema)
    if (!tr) return null
    markListCleanup(tr)
    return tr
  }

  const isMiddle =
    ctx.itemIndex > 0 &&
    ctx.itemIndex < ctx.list.childCount - 1 &&
    li.childCount === 1

  if ((isBackspace || isDelete) && isMiddle) {
    return removeEmptyListItem(state, ctx.listItemDepth)
  }

  if (isEnter) {
    if (isNestedList(ctx, state)) {
      const tr = runLiftListItem(state, state.schema)
      if (!tr) return null
      markListCleanup(tr)
      return tr
    }
    const tr = emptyListItemToParagraph(state, ctx)
    if (!tr) return null
    return tr
  }

  if (isNestedList(ctx, state)) {
    const tr = runLiftListItem(state, state.schema)
    if (!tr) return null
    markListCleanup(tr)
    return tr
  }

  if (li.childCount === 1) {
    const liftTr = runLiftListItem(state, state.schema)
    if (liftTr) {
      markListCleanup(liftTr)
      return liftTr
    }
  }

  return emptyListItemToParagraph(state, ctx)
}

function handleEmptyListItemKeys(view: EditorView, event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return false
  if (!view.state.selection.empty) return false

  const isEnter = event.key === 'Enter' && !event.shiftKey
  const isBackspace = event.key === 'Backspace'
  const isDelete = event.key === 'Delete'

  if (!isEnter && !isBackspace && !isDelete) return false

  const { state } = view
  const $from = state.selection.$from
  const rowCtx = bulletListParagraphRowContext(state)

  const bareGlyphRow =
    rowCtx !== null && $from.parent.type.name === 'paragraph' && isBareListGlyphParagraph($from.parent)

  if ((isBackspace || isDelete) && bareGlyphRow && rowCtx) {
    if (isDelete && !isAtEndOfNode(view.state)) return false

    event.preventDefault()
    const innerStart = $from.start()
    const innerEnd = $from.end()
    const trClear = view.state.tr.delete(innerStart, innerEnd)
    markListCleanup(trClear)
    trClear.setSelection(state.selection.map(trClear.doc, trClear.mapping))
    const afterClear = view.state.apply(trClear)
    const ctxEmpty = emptyListTextblockContext(afterClear)
    if (!ctxEmpty) {
      view.dispatch(trClear)
      return true
    }

    const follow = vacantBulletRowContinuation(afterClear, ctxEmpty, false, isBackspace, isDelete)
    if (!follow || !appendMappedStepsFromFollow(trClear, follow)) {
      view.dispatch(trClear)
      return true
    }

    markListCleanup(trClear)
    trClear.setSelection(state.selection.map(trClear.doc, trClear.mapping))
    view.dispatch(trClear)
    return true
  }

  if (isBackspace && !isAtStartOfNode(view.state)) return false
  if (isDelete && !isAtEndOfNode(view.state)) return false

  const ctx = emptyListTextblockContext(view.state)
  if (!ctx) return false

  const out = vacantBulletRowContinuation(view.state, ctx, isEnter, isBackspace, isDelete)
  if (!out) return false
  view.dispatch(out)
  return true
}

/**
 * After exiting a list, an empty paragraph can sit after a list; a second Backspace was running
 * joinBackward and nuking the list. Only remove the stray paragraph and park the caret in the list.
 */
export function handleStrayEmptyParagraphAfterListBackspace(view: EditorView, event: KeyboardEvent): boolean {
  if (event.key !== 'Backspace' || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey)
    return false
  const { state } = view
  const { $from, empty } = state.selection
  if (!empty) return false
  if (!isAtStartOfNode(state)) return false
  if ($from.parent.type.name !== 'paragraph' || $from.parent.content.size > 0) return false

  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'listItem') return false
  }

  const dParent = $from.depth - 1
  if (dParent < 1) return false
  const ix = $from.index(dParent)
  if (ix === 0) return false
  const parent = $from.node(dParent)
  const prev = parent.child(ix - 1)
  if (!LIST_WRAPPERS.has(prev.type.name)) return false

  const delFrom = $from.before()
  const delTo = $from.after()
  const tr = state.tr.delete(delFrom, delTo)
  markListCleanup(tr)
  const pos = Math.max(1, delFrom - 1)
  const $near = tr.doc.resolve(Math.min(pos, tr.doc.content.size - 1))
  tr.setSelection(TextSelection.near($near, -1))
  view.dispatch(tr)
  return true
}

export function handleListAdvancedKeys(view: EditorView, event: KeyboardEvent): boolean {
  if (handleEmptyListItemKeys(view, event)) return true
  if (handleStrayEmptyParagraphAfterListBackspace(view, event)) return true
  return false
}

/** @deprecated Use handleListAdvancedKeys */
export const handleListAreaBackspaceKeys = handleListAdvancedKeys

/*
 * Full “listId on paragraph + generated markers” Google Docs behavior needs a custom block model
 * and normalization pass; TipTap’s bulletList/orderedList nodes are a pragmatic subset until then.
 */
