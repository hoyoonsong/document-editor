/**
 * Client-side agent tool executor for the TipTap form editor.
 * Same tool names/contract as EigenPal (read_document, find_text, suggest_change)
 * so agent-chat + suggest_change produce red/green tracked edits in-panel.
 */
import type { Editor } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import { blocksToPlainText } from '../lib/formDocBody'
import { ensureParaIds } from './formTrackedChanges'

export type FormToolResult = { data?: unknown; error?: string }

type ParaHit = {
  paraId: string
  pos: number
  node: PmNode
  /** Vanilla text: hide pending insertions, keep deletions as plain text. */
  vanilla: string
}

let nextRevisionId = 1

function revisionId(): number {
  nextRevisionId += 1
  return nextRevisionId
}

function textOfNodeAccepted(node: PmNode): string {
  // Preview as if suggestions accepted: hide deletions, keep insertions + plain
  let out = ''
  node.descendants((child) => {
    if (!child.isText || !child.text) return
    if (child.marks.some((m) => m.type.name === 'deletion')) return
    out += child.text
  })
  return out
}

function collectParagraphs(editor: Editor): ParaHit[] {
  const hits: ParaHit[] = []
  editor.state.doc.forEach((node, offset) => {
    if (node.type.name !== 'paragraph') return
    const paraId =
      typeof node.attrs.paraId === 'string' && node.attrs.paraId
        ? node.attrs.paraId
        : `P${hits.length}`
    hits.push({
      paraId,
      pos: offset,
      node,
      vanilla: textOfNodeAccepted(node),
    })
  })
  return hits
}

function findPara(editor: Editor, paraId: string): ParaHit | null {
  return collectParagraphs(editor).find((p) => p.paraId === paraId) ?? null
}

/** Map accepted-preview offset → PM doc position inside the paragraph. */
function acceptedOffsetToPos(para: ParaHit, acceptedOffset: number): number | null {
  let seen = 0
  let result: number | null = null
  let lastEnd = para.pos + 1

  para.node.descendants((child, pos) => {
    if (!child.isText || !child.text) return
    if (child.marks.some((m) => m.type.name === 'deletion')) return
    const abs = para.pos + 1 + pos
    lastEnd = abs + child.text.length
    const next = seen + child.text.length
    if (result == null && acceptedOffset <= next) {
      result = abs + (acceptedOffset - seen)
    }
    seen = next
  })

  if (result != null) return result
  // Offset at end of paragraph text
  if (acceptedOffset === seen) return lastEnd
  return null
}

function proposeChange(
  editor: Editor,
  input: { paraId: string; search: string; replaceWith: string },
): boolean {
  const search = input.search ?? ''
  const replaceWith = input.replaceWith ?? ''
  let para = findPara(editor, input.paraId)

  // Fallback: locate paragraph by unique search match (wrong/stale paraId)
  if ((!para || (search && !para.vanilla.includes(search))) && search) {
    const hits = collectParagraphs(editor).filter((p) => {
      const i = p.vanilla.indexOf(search)
      return i >= 0 && p.vanilla.indexOf(search, i + 1) < 0
    })
    if (hits.length === 1) para = hits[0]!
  }
  if (!para) return false

  const rev = revisionId()
  const author = 'Assistant'
  const { state } = editor
  const insertionType = state.schema.marks.insertion
  const deletionType = state.schema.marks.deletion
  if (!insertionType || !deletionType) return false

  // Insertion at end
  if (!search && replaceWith) {
    const end = para.pos + para.node.nodeSize - 1
    const mark = insertionType.create({ revisionId: rev, author })
    const node = state.schema.text(replaceWith, [mark])
    editor.view.dispatch(state.tr.insert(end, node))
    return true
  }

  if (!search) return false

  const idx = para.vanilla.indexOf(search)
  if (idx < 0 || para.vanilla.indexOf(search, idx + 1) >= 0) return false

  const from = acceptedOffsetToPos(para, idx)
  const to = acceptedOffsetToPos(para, idx + search.length)
  if (from == null || to == null || to < from) return false

  // Replace accepted-preview span (works over prior tracked marks — sequential edits)
  let tr = state.tr
  if (to > from) tr = tr.delete(from, to)

  const delMark = deletionType.create({ revisionId: rev, author })
  const insMark = insertionType.create({ revisionId: rev, author })
  const nodes = []
  if (search) nodes.push(state.schema.text(search, [delMark]))
  if (replaceWith) nodes.push(state.schema.text(replaceWith, [insMark]))
  if (nodes.length > 0) tr = tr.insert(from, nodes)
  editor.view.dispatch(tr)
  return true
}

function acceptAll(editor: Editor): void {
  const ids = [...listPendingChanges(editor).map((c) => c.revisionId)]
  for (const id of ids) {
    acceptChangeByRevision(editor, id)
  }
}

function rejectAll(editor: Editor): void {
  const ids = [...listPendingChanges(editor).map((c) => c.revisionId)]
  for (const id of ids) {
    rejectChangeByRevision(editor, id)
  }
}

export type PendingChange = {
  revisionId: number
  from: number
  to: number
  deletedText: string
  insertedText: string
}

/** One entry per revision (deletion+insertion with same id = one replacement). */
export function listPendingChanges(editor: Editor | null): PendingChange[] {
  if (!editor) return []
  const byId = new Map<
    number,
    { from: number; to: number; deletedText: string; insertedText: string }
  >()

  editor.state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return
    for (const m of node.marks) {
      if (m.type.name !== 'insertion' && m.type.name !== 'deletion') continue
      const id = Number(m.attrs.revisionId) || 0
      const cur = byId.get(id) ?? {
        from: pos,
        to: pos + node.nodeSize,
        deletedText: '',
        insertedText: '',
      }
      cur.from = Math.min(cur.from, pos)
      cur.to = Math.max(cur.to, pos + node.nodeSize)
      if (m.type.name === 'deletion') cur.deletedText += node.text
      if (m.type.name === 'insertion') cur.insertedText += node.text
      byId.set(id, cur)
    }
  })

  return [...byId.entries()]
    .map(([revisionId, v]) => ({ revisionId, ...v }))
    .sort((a, b) => a.from - b.from)
}

export function acceptChangeByRevision(editor: Editor | null, revisionId: number): boolean {
  if (!editor) return false
  const { state } = editor
  const deletionType = state.schema.marks.deletion
  const insertionType = state.schema.marks.insertion
  if (!deletionType || !insertionType) return false

  const deletions: Array<{ from: number; to: number }> = []
  const insertions: Array<{ from: number; to: number }> = []

  state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return
    for (const m of node.marks) {
      if (Number(m.attrs.revisionId) !== revisionId) continue
      if (m.type === deletionType) deletions.push({ from: pos, to: pos + node.nodeSize })
      if (m.type === insertionType) insertions.push({ from: pos, to: pos + node.nodeSize })
    }
  })

  if (deletions.length === 0 && insertions.length === 0) return false

  let tr = state.tr
  for (const r of [...deletions].sort((a, b) => b.from - a.from)) {
    tr = tr.delete(r.from, r.to)
  }
  // Strip insertion marks for this revision on the updated doc
  tr.doc.descendants((node, pos) => {
    if (!node.isText) return
    const mark = node.marks.find(
      (m) => m.type === insertionType && Number(m.attrs.revisionId) === revisionId,
    )
    if (mark) tr = tr.removeMark(pos, pos + node.nodeSize, insertionType)
  })
  editor.view.dispatch(tr)
  return true
}

export function rejectChangeByRevision(editor: Editor | null, revisionId: number): boolean {
  if (!editor) return false
  const { state } = editor
  const deletionType = state.schema.marks.deletion
  const insertionType = state.schema.marks.insertion
  if (!deletionType || !insertionType) return false

  const insertions: Array<{ from: number; to: number }> = []

  state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return
    for (const m of node.marks) {
      if (Number(m.attrs.revisionId) !== revisionId) continue
      if (m.type === insertionType) insertions.push({ from: pos, to: pos + node.nodeSize })
    }
  })

  let tr = state.tr
  for (const r of [...insertions].sort((a, b) => b.from - a.from)) {
    tr = tr.delete(r.from, r.to)
  }
  tr.doc.descendants((node, pos) => {
    if (!node.isText) return
    const mark = node.marks.find(
      (m) => m.type === deletionType && Number(m.attrs.revisionId) === revisionId,
    )
    if (mark) tr = tr.removeMark(pos, pos + node.nodeSize, deletionType)
  })
  editor.view.dispatch(tr)
  return true
}

/** Focus a pending change in the editor so the user can review it. */
export function focusPendingChange(editor: Editor | null, change: PendingChange): void {
  if (!editor || change.from >= change.to) return
  try {
    editor.chain().focus().setTextSelection({ from: change.from, to: change.to }).run()
    const dom = editor.view.domAtPos(change.from)
    const el =
      dom.node instanceof HTMLElement
        ? dom.node
        : dom.node.parentElement
    el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  } catch {
    /* ignore */
  }
}

export function countPendingChanges(editor: Editor | null): number {
  return listPendingChanges(editor).length
}

/** Plain text as if all suggestions were accepted (for Done → host field). */
export function plainTextAcceptingChanges(editor: Editor): string {
  const blocks: string[] = []
  editor.state.doc.forEach((node) => {
    if (!node.isTextblock) return
    let line = ''
    node.descendants((child) => {
      if (child.type.name === 'hardBreak') {
        line += '\n'
        return
      }
      if (!child.isText || !child.text) return
      if (child.marks.some((m) => m.type.name === 'deletion')) return
      line += child.text
    })
    // A trailing hard break is the paragraph boundary, not another blank line.
    blocks.push(line.replace(/\n+$/g, ''))
  })
  return blocksToPlainText(blocks)
}

export function executeFormAgentTool(
  editor: Editor | null,
  toolName: string,
  input: Record<string, unknown>,
): FormToolResult {
  if (!editor) return { error: 'Editor not ready' }
  ensureParaIds(editor)

  switch (toolName) {
    case 'read_document': {
      const paras = collectParagraphs(editor)
      const from =
        typeof input.fromIndex === 'number' ? Math.max(0, input.fromIndex) : 0
      const to =
        typeof input.toIndex === 'number'
          ? Math.min(paras.length - 1, input.toIndex)
          : paras.length - 1
      const slice = paras.slice(from, to + 1)
      const text = slice.map((p) => `[${p.paraId}] ${p.vanilla}`).join('\n')
      return { data: text || '(empty)' }
    }
    case 'read_selection': {
      const { from, to, empty } = editor.state.selection
      const paras = collectParagraphs(editor)
      const $from = editor.state.selection.$from
      let para: ParaHit | null = null
      for (const p of paras) {
        if ($from.pos >= p.pos && $from.pos < p.pos + p.node.nodeSize) {
          para = p
          break
        }
      }
      if (!para) return { error: 'No selection (editor not focused).' }
      const selectedText = empty
        ? ''
        : editor.state.doc.textBetween(from, to, '\n')
      return {
        data: {
          paraId: para.paraId,
          selectedText,
          paragraphText: para.vanilla,
        },
      }
    }
    case 'find_text': {
      const query = typeof input.query === 'string' ? input.query : ''
      if (!query) return { error: 'query required' }
      const caseSensitive = input.caseSensitive === true
      const limit = typeof input.limit === 'number' ? input.limit : 20
      const q = caseSensitive ? query : query.toLowerCase()
      const matches: Array<{ paraId: string; match: string; context: string }> = []
      for (const p of collectParagraphs(editor)) {
        const hay = caseSensitive ? p.vanilla : p.vanilla.toLowerCase()
        const idx = hay.indexOf(q)
        if (idx < 0) continue
        const match = p.vanilla.slice(idx, idx + query.length)
        const start = Math.max(0, idx - 40)
        const end = Math.min(p.vanilla.length, idx + query.length + 40)
        matches.push({
          paraId: p.paraId,
          match,
          context: p.vanilla.slice(start, end),
        })
        if (matches.length >= limit) break
      }
      if (matches.length === 0) return { data: 'No matches.' }
      return { data: matches }
    }
    case 'suggest_change': {
      const paraId = typeof input.paraId === 'string' ? input.paraId : ''
      const search = typeof input.search === 'string' ? input.search : ''
      const replaceWith =
        typeof input.replaceWith === 'string' ? input.replaceWith : ''
      if (!paraId) return { error: 'paraId required' }
      const ok = proposeChange(editor, { paraId, search, replaceWith })
      if (!ok) {
        return {
          error:
            'Could not propose change. Possible causes: paraId not found; search missing or ambiguous; or the target overlaps an existing tracked change.',
        }
      }
      if (!search) return { data: `Insertion proposed on ${paraId}.` }
      if (!replaceWith) return { data: `Deletion proposed: "${search}" on ${paraId}.` }
      return {
        data: `Replacement proposed: "${search}" → "${replaceWith}" on ${paraId}.`,
      }
    }
    case 'scroll':
      return { data: 'Scroll not needed in form field editor.' }
    case 'fetch_url':
      return {
        data: 'fetch_url runs on the server — no client action needed.',
      }
    default:
      return {
        error: `Tool "${toolName}" is not available in the form field editor. Use read_document, find_text, read_selection, suggest_change, or fetch_url.`,
      }
  }
}

export function acceptAllFormChanges(editor: Editor | null): void {
  if (editor) acceptAll(editor)
}

export function rejectAllFormChanges(editor: Editor | null): void {
  if (editor) rejectAll(editor)
}
