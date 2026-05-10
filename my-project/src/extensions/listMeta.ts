import type { ResolvedPos } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'

/** Set on transactions from list Backspace/Enter/Delete handlers so normalization can strip stray trigger text. */
export const LIST_CLEANUP_META = 'listCleanup'

export function markListCleanup(tr: Transaction): void {
  tr.setMeta(LIST_CLEANUP_META, true)
}

export function isInsideListItem($pos: ResolvedPos): boolean {
  for (let d = $pos.depth; d > 0; d--) {
    if ($pos.node(d).type.name === 'listItem') return true
  }
  return false
}
