import { InputRule } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'

import { isInsideListItem } from './listMeta'

/** Block auto-convert when the caret is inside a list item (dash/bullets are metadata, not "- " text). */
export function shouldBlockListAutoConvert(state: EditorState): boolean {
  return isInsideListItem(state.selection.$from)
}

/**
 * Wraps a stock InputRule so list triggers never fire inside listItem or during list-cleanup transactions.
 */
export function guardListAutoConvertInputRule(rule: InputRule): InputRule {
  const prev = rule.handler
  return new InputRule({
    find: rule.find,
    undoable: rule.undoable,
    handler: (props) => {
      if (shouldBlockListAutoConvert(props.state)) return null
      return prev(props)
    },
  })
}
