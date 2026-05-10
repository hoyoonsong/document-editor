import type { Editor } from '@tiptap/core'
import { findParentNode } from '@tiptap/core'
import type { Node as PMNode, NodeType } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { canJoin } from '@tiptap/pm/transform'

const LIST_TYPES = new Set(['bulletList', 'orderedList'])

function joinListBackwards(tr: Transaction, listType: NodeType): boolean {
  const list = findParentNode((node) => node.type === listType)(tr.selection)
  if (!list) return true
  const before = tr.doc.resolve(Math.max(0, list.pos - 1)).before(list.depth)
  if (before === undefined) return true
  const nodeBefore = tr.doc.nodeAt(before)
  const canJoinBackwards = list.node.type === nodeBefore?.type && canJoin(tr.doc, list.pos)
  if (!canJoinBackwards) return true
  tr.join(list.pos)
  return true
}

function joinListForwards(tr: Transaction, listType: NodeType): boolean {
  const list = findParentNode((node) => node.type === listType)(tr.selection)
  if (!list) return true
  const after = tr.doc.resolve(list.start).after(list.depth)
  if (after === undefined) return true
  const nodeAfter = tr.doc.nodeAt(after)
  const canJoinForwards = list.node.type === nodeAfter?.type && canJoin(tr.doc, after)
  if (!canJoinForwards) return true
  tr.join(after)
  return true
}

function finalizeListMorphTransaction(
  editor: Editor,
  tr: Transaction,
  bulletType: NodeType,
  orderedType: NodeType,
): void {
  joinListBackwards(tr, bulletType)
  joinListForwards(tr, bulletType)
  joinListBackwards(tr, orderedType)
  joinListForwards(tr, orderedType)
  const sel = editor.state.selection.map(tr.doc, tr.mapping)
  tr.setSelection(sel)
}

/** Replace only the enclosing list wrapper (same items/depth); mirrors TipTap toggleList joins. */
function swapListWrapperType(editor: Editor, scope: { listPos: number; listEnd: number }, toOrdered: boolean): boolean {
  const { state } = editor
  const node = state.doc.nodeAt(scope.listPos)
  if (!node || !LIST_TYPES.has(node.type.name)) return false

  const bulletType = state.schema.nodes.bulletList
  const orderedType = state.schema.nodes.orderedList
  if (!bulletType || !orderedType) return false

  const newType = toOrdered ? orderedType : bulletType
  const attrs = toOrdered ? { start: 1, type: null as string | null } : { variant: 'disc' as const }

  return editor
    .chain()
    .focus()
    .command(({ tr, state: st, dispatch }) => {
      tr.setNodeMarkup(scope.listPos, newType, attrs)
      const mappedSel = st.selection.map(tr.doc, tr.mapping)
      tr.setSelection(mappedSel)
      finalizeListMorphTransaction(editor, tr, bulletType, orderedType)
      if (dispatch) dispatch(tr)
      return true
    })
    .run()
}

export function enclosingListBounds($pos: import('@tiptap/pm/model').ResolvedPos): {
  listPos: number
  listEnd: number
} | null {
  for (let d = $pos.depth; d > 0; d--) {
    const n = $pos.node(d)
    if (LIST_TYPES.has(n.type.name)) {
      const listPos = $pos.before(d)
      return { listPos, listEnd: listPos + n.nodeSize }
    }
  }
  return null
}

export function sharedListScope(
  state: import('@tiptap/pm/state').EditorState,
  from: number,
  to: number,
): { listPos: number; listEnd: number } | null {
  const a = enclosingListBounds(state.doc.resolve(from))
  const b = enclosingListBounds(state.doc.resolve(to))
  if (!a || !b || a.listPos !== b.listPos) return null
  return a
}

/** True when [from,to] overlaps any list subtree (range selections across nesting). */
export function selectionTouchesAnyList(state: EditorState, from: number, to: number): boolean {
  let hit = false
  state.doc.nodesBetween(from, to, (node) => {
    if (LIST_TYPES.has(node.type.name)) {
      hit = true
      return false
    }
  })
  return hit
}

/**
 * Wrapper swap safe only when every intersected direct child listItem is fully inside the selection.
 * Prevents turning a whole nesting level into OL when only part of its rows were dragged.
 */
export function listQualifiesForWrapperSwap(
  listPos: number,
  listNode: PMNode,
  from: number,
  to: number,
): boolean {
  let offset = listPos + 1
  let anySelected = false
  for (let i = 0; i < listNode.childCount; i++) {
    const child = listNode.child(i)
    const cFrom = offset
    const cTo = offset + child.nodeSize
    offset = cTo
    const overlaps = to > cFrom && from < cTo
    if (!overlaps) continue
    anySelected = true
    if (from > cFrom || to < cTo) return false
  }
  return anySelected
}

function collectListsOverlappingRange(state: EditorState, from: number, to: number): Array<{ pos: number; node: PMNode }> {
  const byPos = new Map<number, PMNode>()
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (LIST_TYPES.has(node.type.name)) {
      byPos.set(pos, node)
    }
  })
  const entries = [...byPos.entries()].map(([pos, node]) => ({ pos, node }))
  entries.sort((a, b) => {
    const da = state.doc.resolve(a.pos + 1).depth
    const db = state.doc.resolve(b.pos + 1).depth
    return db - da
  })
  return entries
}

/** Ordered-list toolbar: bullet↔ordered on every fully-selected intersecting wrapper (deepest inward). */
function applyOrderedToolbarToOverlappingLists(editor: Editor): boolean {
  const { state } = editor
  const sel = state.selection
  const { from, to } = sel
  if (sel.empty || from >= to) return false

  const lists = collectListsOverlappingRange(state, from, to)
  const candidates = lists.filter(({ pos, node }) => listQualifiesForWrapperSwap(pos, node, from, to))
  if (!candidates.length) return false

  const bulletType = state.schema.nodes.bulletList
  const orderedType = state.schema.nodes.orderedList
  if (!bulletType || !orderedType) return false

  candidates.sort((a, b) => b.pos - a.pos)

  return editor
    .chain()
    .focus()
    .command(({ tr, state: st, dispatch }) => {
      for (const { pos } of candidates) {
        const n = tr.doc.nodeAt(pos)
        if (!n || !LIST_TYPES.has(n.type.name)) continue
        if (n.type.name === 'bulletList') {
          tr.setNodeMarkup(pos, orderedType, { start: 1, type: null })
        } else {
          tr.setNodeMarkup(pos, bulletType, { variant: 'disc' })
        }
      }
      tr.setSelection(st.selection.map(tr.doc, tr.mapping))
      finalizeListMorphTransaction(editor, tr, bulletType, orderedType)
      if (dispatch) dispatch(tr)
      return true
    })
    .run()
}

/** Bulleted toolbar: ordered→bullet on every intersecting wrapper that qualifies (no destructive clearNodes). */
function applyBulletToolbarToOverlappingOrderedLists(editor: Editor): boolean {
  const { state } = editor
  const sel = state.selection
  const { from, to } = sel
  if (sel.empty || from >= to) return false

  const lists = collectListsOverlappingRange(state, from, to)
  const candidates = lists.filter(
    ({ pos, node }) => node.type.name === 'orderedList' && listQualifiesForWrapperSwap(pos, node, from, to),
  )
  if (!candidates.length) return false

  const bulletType = state.schema.nodes.bulletList
  const orderedType = state.schema.nodes.orderedList
  if (!bulletType || !orderedType) return false

  candidates.sort((a, b) => b.pos - a.pos)

  return editor
    .chain()
    .focus()
    .command(({ tr, state: st, dispatch }) => {
      for (const { pos } of candidates) {
        const n = tr.doc.nodeAt(pos)
        if (!n || n.type.name !== 'orderedList') continue
        tr.setNodeMarkup(pos, bulletType, { variant: 'disc' })
      }
      tr.setSelection(st.selection.map(tr.doc, tr.mapping))
      finalizeListMorphTransaction(editor, tr, bulletType, orderedType)
      if (dispatch) dispatch(tr)
      return true
    })
    .run()
}

/**
 * Innermost enclosing list (nested bullet/ordered scope), so nested items convert without touching parent.
 */
export function toggleContiguousBulletList(editor: Editor): boolean {
  const { state } = editor
  const sel = state.selection
  const scope = sel.empty
    ? enclosingListBounds(sel.$from)
    : sharedListScope(state, sel.from, sel.to)

  if (!scope) {
    if (!sel.empty && selectionTouchesAnyList(state, sel.from, sel.to)) {
      const ok = applyBulletToolbarToOverlappingOrderedLists(editor)
      if (!ok) return false
      return true
    }
    return editor.chain().focus().toggleBulletList().run()
  }

  const node = state.doc.nodeAt(scope.listPos)
  if (!node || !LIST_TYPES.has(node.type.name)) {
    return editor.chain().focus().toggleBulletList().run()
  }

  if (!sel.empty) {
    if (!listQualifiesForWrapperSwap(scope.listPos, node, sel.from, sel.to)) {
      const ok = applyBulletToolbarToOverlappingOrderedLists(editor)
      if (ok) return true
      if (selectionTouchesAnyList(state, sel.from, sel.to)) return false
    }
  }

  if (node.type.name === 'orderedList') {
    return swapListWrapperType(editor, scope, false)
  }

  const $start = state.doc.resolve(scope.listPos + 1)
  const $end = state.doc.resolve(scope.listEnd - 1)
  const innerSel = TextSelection.between($start, $end, -1)

  return editor.chain().focus().setTextSelection(innerSel).toggleBulletList().run()
}

export function toggleContiguousOrderedList(editor: Editor): boolean {
  const { state } = editor
  const sel = state.selection

  const scopeForNonEmpty =
    sel.empty ? null : sharedListScope(state, sel.from, sel.to)

  const scope = sel.empty ? enclosingListBounds(sel.$from) : scopeForNonEmpty

  if (!scope) {
    if (!sel.empty && selectionTouchesAnyList(state, sel.from, sel.to)) {
      const ok = applyOrderedToolbarToOverlappingLists(editor)
      if (!ok) return false
      return true
    }
    return editor.chain().focus().toggleOrderedList().run()
  }

  const node = state.doc.nodeAt(scope.listPos)
  if (!node || !LIST_TYPES.has(node.type.name)) {
    return editor.chain().focus().toggleOrderedList().run()
  }

  if (!sel.empty) {
    if (!listQualifiesForWrapperSwap(scope.listPos, node, sel.from, sel.to)) {
      const ok = applyOrderedToolbarToOverlappingLists(editor)
      if (ok) return true
      if (selectionTouchesAnyList(state, sel.from, sel.to)) return false
    }
  }

  const toOrdered = node.type.name === 'bulletList'
  return swapListWrapperType(editor, scope, toOrdered)
}

export const toggleBulletListSmart = toggleContiguousBulletList
export const toggleOrderedListSmart = toggleContiguousOrderedList

/**
 * Change bullet marker style without toggling list off (dash vs disc). Does not insert "-" in text.
 */
export function setBulletListVariant(editor: Editor, variant: 'disc' | 'dash'): boolean {
  const { state } = editor
  const $from = state.selection.$from
  let bulletDepth = -1
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'bulletList') {
      bulletDepth = d
      break
    }
  }
  if (bulletDepth < 0) return false
  const pos = $from.before(bulletDepth)
  const node = state.doc.nodeAt(pos)
  if (!node || node.type.name !== 'bulletList') return false

  return editor
    .chain()
    .focus()
    .command(({ tr, dispatch }) => {
      if (dispatch) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, variant })
      }
      return true
    })
    .run()
}

export const setBulletMarkerSmart = setBulletListVariant
