/**
 * Fork of prosemirror-tables `columnResizing` that allows resizing the first column
 * from the table's left edge (upstream returns -1 for that handle).
 * @see https://github.com/ProseMirror/prosemirror-tables — MIT
 */
import { Plugin } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { Attrs } from '@tiptap/pm/model'
import {
  TableMap,
  cellAround,
  columnResizingPluginKey,
  pointsAtCell,
  tableNodeTypes,
  updateColumnsOnResize,
} from 'prosemirror-tables'

type ColumnResizingOpts = {
  handleWidth?: number
  cellMinWidth?: number
  defaultCellMinWidth?: number
  View?: (new (node: import('@tiptap/pm/model').Node, cellMinWidth: number) => import('@tiptap/pm/view').NodeView) | null
  lastColumnResizable?: boolean
}

class ResizeState {
  activeHandle: number
  dragging: { startX: number; startWidth: number } | false

  constructor(activeHandle: number, dragging: { startX: number; startWidth: number } | false) {
    this.activeHandle = activeHandle
    this.dragging = dragging
  }

  apply(tr: import('@tiptap/pm/state').Transaction): ResizeState {
    const action = tr.getMeta(columnResizingPluginKey) as
      | { setHandle?: number; setDragging?: { startX: number; startWidth: number } | null }
      | undefined
    if (action?.setHandle != null) return new ResizeState(action.setHandle, false)
    if (action && 'setDragging' in action && action.setDragging !== undefined) {
      return new ResizeState(this.activeHandle, action.setDragging ?? false)
    }
    if (this.activeHandle > -1 && tr.docChanged) {
      let handle = tr.mapping.map(this.activeHandle, -1)
      if (!pointsAtCell(tr.doc.resolve(handle))) handle = -1
      return new ResizeState(handle, this.dragging)
    }
    return this
  }
}

function domCellAround(target: EventTarget | null): HTMLTableCellElement | null {
  let el = target as Node | null
  while (el && (el as HTMLElement).nodeName !== 'TD' && (el as HTMLElement).nodeName !== 'TH') {
    const h = el as HTMLElement
    if (h.classList?.contains('ProseMirror')) return null
    el = h.parentNode
  }
  return el as HTMLTableCellElement | null
}

function edgeCell(
  view: EditorView,
  event: MouseEvent,
  side: 'left' | 'right',
  handleWidth: number,
): number {
  const offset = side === 'right' ? -handleWidth : handleWidth
  const found = view.posAtCoords({
    left: event.clientX + offset,
    top: event.clientY,
  })
  if (!found) return -1
  const $cell = cellAround(view.state.doc.resolve(found.pos))
  if (!$cell) return -1
  if (side === 'right') return $cell.pos
  const map = TableMap.get($cell.node(-1))
  const start = $cell.start(-1)
  const index = map.map.indexOf($cell.pos - start)
  if (index % map.width === 0) return $cell.pos
  return start + map.map[index - 1]
}

function draggedWidth(
  dragging: { startX: number; startWidth: number },
  event: MouseEvent,
  resizeMinWidth: number,
) {
  return Math.max(resizeMinWidth, dragging.startWidth + (event.clientX - dragging.startX))
}

function currentColWidth(view: EditorView, cellPos: number, { colspan, colwidth }: Attrs) {
  const width = colwidth && Array.isArray(colwidth) ? colwidth[colwidth.length - 1] : null
  if (width) return width as number
  const dom = view.domAtPos(cellPos)
  let domWidth = (dom.node.childNodes[dom.offset] as HTMLElement).offsetWidth
  let parts = colspan as number
  if (colwidth && Array.isArray(colwidth)) {
    for (let i = 0; i < colspan; i++) {
      if (colwidth[i]) {
        domWidth -= colwidth[i] as number
        parts--
      }
    }
  }
  return domWidth / parts
}

function updateHandle(view: EditorView, value: number) {
  view.dispatch(view.state.tr.setMeta(columnResizingPluginKey, { setHandle: value }))
}

function zeroes(n: number) {
  return Array(n).fill(0) as number[]
}

function updateColumnWidth(view: EditorView, cell: number, width: number) {
  const $cell = view.state.doc.resolve(cell)
  const table = $cell.node(-1)
  const map = TableMap.get(table)
  const start = $cell.start(-1)
  const col = map.colCount($cell.pos - start) + $cell.nodeAfter!.attrs.colspan - 1
  const tr = view.state.tr
  for (let row = 0; row < map.height; row++) {
    const mapIndex = row * map.width + col
    if (row && map.map[mapIndex] === map.map[mapIndex - map.width]) continue
    const pos = map.map[mapIndex]
    const attrs = table.nodeAt(pos)!.attrs
    const index = attrs.colspan === 1 ? 0 : col - map.colCount(pos)
    if (attrs.colwidth && attrs.colwidth[index] === width) continue
    const colwidth = attrs.colwidth ? attrs.colwidth.slice() : zeroes(attrs.colspan)
    colwidth[index] = width
    tr.setNodeMarkup(start + pos, null, {
      ...attrs,
      colwidth,
    })
  }
  if (tr.docChanged) view.dispatch(tr)
}

function displayColumnWidth(
  view: EditorView,
  cell: number,
  width: number,
  defaultCellMinWidth: number,
) {
  const $cell = view.state.doc.resolve(cell)
  const table = $cell.node(-1)
  const start = $cell.start(-1)
  const col = TableMap.get(table).colCount($cell.pos - start) + $cell.nodeAfter!.attrs.colspan - 1
  let dom = view.domAtPos($cell.start(-1)).node as HTMLElement
  while (dom && dom.nodeName !== 'TABLE') dom = dom.parentNode as HTMLElement
  if (!dom) return
  const tableEl = dom as HTMLTableElement
  const colgroup = tableEl.firstChild as HTMLTableColElement
  updateColumnsOnResize(table, colgroup, tableEl, defaultCellMinWidth, col, width)
}

function handleDecorations(state: import('@tiptap/pm/state').EditorState, cell: number) {
  const decorations: Decoration[] = []
  const $cell = state.doc.resolve(cell)
  const table = $cell.node(-1)
  if (!table) return DecorationSet.empty
  const map = TableMap.get(table)
  const start = $cell.start(-1)
  const col = map.colCount($cell.pos - start) + $cell.nodeAfter!.attrs.colspan - 1
  const pluginDragging = columnResizingPluginKey.getState(state)?.dragging

  for (let row = 0; row < map.height; row++) {
    const index = col + row * map.width
    if (
      (col === map.width - 1 || map.map[index] !== map.map[index + 1]) &&
      (row === 0 || map.map[index] !== map.map[index - map.width])
    ) {
      const cellOffset = map.map[index]
      const cellNode = table.nodeAt(cellOffset)
      if (!cellNode) continue
      const widgetPos = start + cellOffset + cellNode.nodeSize - 1
      const dom = document.createElement('div')
      dom.className = 'column-resize-handle'
      if (pluginDragging)
        decorations.push(
          Decoration.node(start + cellOffset, start + cellOffset + cellNode.nodeSize, {
            class: 'column-resize-dragging',
          }),
        )
      decorations.push(Decoration.widget(widgetPos, dom))
    }
  }
  return DecorationSet.create(state.doc, decorations)
}

function handleMouseMove(view: EditorView, event: MouseEvent, handleWidth: number, lastColumnResizable: boolean) {
  if (!view.editable) return
  const pluginState = columnResizingPluginKey.getState(view.state)
  if (!pluginState || pluginState.dragging) return
  const target = domCellAround(event.target)
  let cell = -1
  if (target) {
    const { left, right } = target.getBoundingClientRect()
    if (event.clientX - left <= handleWidth) cell = edgeCell(view, event, 'left', handleWidth)
    else if (right - event.clientX <= handleWidth) cell = edgeCell(view, event, 'right', handleWidth)
  }
  if (cell === pluginState.activeHandle) return
  if (!lastColumnResizable && cell !== -1) {
    const $cell = view.state.doc.resolve(cell)
    const table = $cell.node(-1)
    const map = TableMap.get(table)
    const tableStart = $cell.start(-1)
    if (map.colCount($cell.pos - tableStart) + $cell.nodeAfter!.attrs.colspan - 1 === map.width - 1) return
  }
  updateHandle(view, cell)
}

function handleMouseLeave(view: EditorView) {
  if (!view.editable) return
  const pluginState = columnResizingPluginKey.getState(view.state)
  if (pluginState && pluginState.activeHandle > -1 && !pluginState.dragging) updateHandle(view, -1)
}

function handleMouseDown(view: EditorView, event: MouseEvent, cellMinWidth: number, defaultCellMinWidth: number) {
  if (!view.editable) return false
  const win = view.dom.ownerDocument.defaultView ?? window
  const pluginState = columnResizingPluginKey.getState(view.state)
  if (!pluginState || pluginState.activeHandle === -1 || pluginState.dragging) return false
  const cellNode = view.state.doc.nodeAt(pluginState.activeHandle)
  if (!cellNode) return false
  const width = currentColWidth(view, pluginState.activeHandle, cellNode.attrs)
  view.dispatch(
    view.state.tr.setMeta(columnResizingPluginKey, {
      setDragging: { startX: event.clientX, startWidth: width },
    }),
  )
  function finish(ev: MouseEvent) {
    win.removeEventListener('mouseup', finish)
    win.removeEventListener('mousemove', move)
    const st = columnResizingPluginKey.getState(view.state)
    if (st?.dragging) {
      updateColumnWidth(view, st.activeHandle, draggedWidth(st.dragging, ev, cellMinWidth))
      view.dispatch(view.state.tr.setMeta(columnResizingPluginKey, { setDragging: null }))
    }
  }
  function move(ev: MouseEvent) {
    if (!ev.which) return finish(ev)
    const st = columnResizingPluginKey.getState(view.state)
    if (st?.dragging) {
      const dragged = draggedWidth(st.dragging, ev, cellMinWidth)
      displayColumnWidth(view, st.activeHandle, dragged, defaultCellMinWidth)
    }
  }
  displayColumnWidth(view, pluginState.activeHandle, width, defaultCellMinWidth)
  win.addEventListener('mouseup', finish)
  win.addEventListener('mousemove', move)
  event.preventDefault()
  return true
}

export function columnResizingFirstCol({
  handleWidth = 5,
  cellMinWidth = 25,
  defaultCellMinWidth = 100,
  View = null,
  lastColumnResizable = true,
}: ColumnResizingOpts = {}) {
  const plugin = new Plugin({
    key: columnResizingPluginKey,
    state: {
      init(_, state) {
        const nodeViews = plugin.spec.props?.nodeViews
        const tableName = tableNodeTypes(state.schema).table.name
        if (View && nodeViews)
          (nodeViews as Record<string, unknown>)[tableName] = (node: import('@tiptap/pm/model').Node) =>
            new View(node, defaultCellMinWidth)
        return new ResizeState(-1, false)
      },
      apply(tr, prev) {
        return prev.apply(tr)
      },
    },
    props: {
      attributes: (state) => {
        const st = columnResizingPluginKey.getState(state)
        return { class: st && st.activeHandle > -1 ? 'resize-cursor' : '' }
      },
      handleDOMEvents: {
        mousemove: (view, event) => {
          handleMouseMove(view, event, handleWidth, lastColumnResizable)
        },
        mouseleave: (view) => {
          handleMouseLeave(view)
        },
        mousedown: (view, event) => {
          return handleMouseDown(view, event, cellMinWidth, defaultCellMinWidth)
        },
      },
      decorations: (state) => {
        const st = columnResizingPluginKey.getState(state)
        if (st && st.activeHandle > -1) return handleDecorations(state, st.activeHandle)
        return DecorationSet.empty
      },
      nodeViews: {},
    },
  })
  return plugin
}
