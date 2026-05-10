import { Table } from '@tiptap/extension-table/table'
import { tableEditing } from 'prosemirror-tables'

import { columnResizingFirstCol } from './columnResizingFirstCol'

/**
 * Same as TipTap `Table`, but column resize handles include the table's left edge
 * so the first column can be narrowed without moving the whole table.
 */
export const PatchedTable = Table.extend({
  addProseMirrorPlugins() {
    const isResizable = this.options.resizable && this.editor.isEditable
    return [
      ...(isResizable
        ? [
            columnResizingFirstCol({
              handleWidth: this.options.handleWidth,
              cellMinWidth: this.options.cellMinWidth,
              defaultCellMinWidth: this.options.cellMinWidth,
              View: this.options.View as (new (
                node: import('@tiptap/pm/model').Node,
                cellMinWidth: number,
              ) => import('@tiptap/pm/view').NodeView) | null,
              lastColumnResizable: this.options.lastColumnResizable,
            }),
          ]
        : []),
      tableEditing({
        allowTableNodeSelection: this.options.allowTableNodeSelection,
      }),
    ]
  },
})
