export { az as ResolvedStyleAttrs, b as addColumnLeft, c as addColumnRight, d as addRowAbove, e as addRowBelow, f as addTabStop, g as alignCenter, h as alignJustify, i as alignLeft, j as alignRight, k as applyStyle, l as applyTableStyle, m as autoFitContents, n as clearFontFamily, o as clearFontSize, p as clearFormatting, q as clearHighlight, r as clearStyle, s as clearTextColor, aA as createRemoveMarkCommand, aB as createSetMarkCommand, t as decreaseIndent, u as decreaseListLevel, v as deleteColumn, w as deleteRow, x as deleteTable, y as distributeColumns, aC as doubleSpacing, z as generateTOC, A as getHyperlinkAttrs, B as getListInfo, C as getMarkAttr, D as getParagraphAlignment, E as getParagraphBidi, G as getSelectedText, I as getStyleId, J as increaseIndent, K as increaseListLevel, L as insertHyperlink, M as insertPageBreak, N as insertTable, O as isHyperlinkActive, P as isInList, Q as isMarkActive, R as mergeCells, aD as oneAndHalfSpacing, S as removeHyperlink, V as removeList, W as removeTabStop, X as removeTableBorders, Y as selectColumn, Z as selectRow, _ as selectTable, $ as setAlignment, a0 as setAllTableBorders, a1 as setCellBorder, a2 as setCellFillColor, a3 as setCellMargins, a4 as setCellTextDirection, a5 as setCellVerticalAlign, a6 as setFontFamily, a7 as setFontSize, a8 as setHighlight, a9 as setHyperlink, aa as setIndentFirstLine, ab as setIndentLeft, ac as setIndentRight, ad as setInsideTableBorders, ae as setLineSpacing, af as setLtr, ag as setOutsideTableBorders, ah as setRowHeight, ai as setRtl, aE as setSpaceAfter, aF as setSpaceBefore, aj as setTableBorderColor, ak as setTableBorderWidth, al as setTableBorders, am as setTableProperties, an as setTextColor, aG as setUnderlineStyle, aH as singleSpacing, ao as splitCell, ap as toggleBold, aq as toggleBulletList, ar as toggleHeaderRow, as as toggleItalic, at as toggleNoWrap, au as toggleNumberedList, av as toggleStrike, aw as toggleSubscript, ax as toggleSuperscript, ay as toggleUnderline } from '../../pageBreak-DfO3PV2c.mjs';
import { EditorState, Transaction, Command } from 'prosemirror-state';
import { I as ImageLayoutTarget, S as SetImageWrapTypeOptions } from '../../ImageExtension-CYj1SVkB.mjs';
export { A as AnchorWrapType } from '../../ImageExtension-CYj1SVkB.mjs';
export { B as BorderPreset, T as TableContextInfo, g as getTableContext, i as isInTable } from '../../TableExtension-IidooshA.mjs';
import 'prosemirror-model';
import '../../formatting-DUvml3AN.mjs';
import '../../wrapTypes-BFdv7kiv.mjs';

/**
 * ProseMirror table cell splitting — dialog-backed split with explicit
 * row/column input.
 *
 * Uses the shared split algorithm from utils/tableSplitAlgorithm.ts for the
 * core layout computation, then maps the result back into ProseMirror
 * transactions.
 */

interface SplitCellDialogConfig {
    minRows: number;
    minCols: number;
    initialRows: number;
    initialCols: number;
    /** Captured row index of the target cell at dialog-open time */
    capturedCellRow: number;
    /** Captured column index of the target cell at dialog-open time */
    capturedCellCol: number;
}
declare function getSplitCellDialogConfig(state: EditorState): SplitCellDialogConfig | null;
declare function splitActiveTableCell(state: EditorState, dispatch: ((tr: Transaction) => void) | undefined, rows: number, cols: number, 
/** Target cell row/col captured at dialog-open time. Falls back to current cursor. */
targetRow?: number, targetCol?: number): boolean;

/**
 * Image commands — thin re-exports from the extension system.
 *
 * Wrap-type transitions for floating images. Inline↔anchor conversions are
 * structural and live in a follow-up; this surface only covers anchor↔anchor.
 */

/**
 * Change a floating image's wrap layout. `pos` is the PM document position of
 * the image node; `target` is either an OOXML wrap type (square / tight /
 * topAndBottom / behind / inFront / inline) or a directional convenience
 * choice (`squareLeft` / `squareRight`).
 *
 * `opts.initialPositionEmu` is used when promoting an inline image to an
 * anchor — the caller measures the image's current rendered offset relative
 * to the column origin in EMUs and passes it through, so the new float lands
 * exactly where the inline glyph used to sit (matches Word's behavior).
 */
declare function setImageWrapType(pos: number, target: ImageLayoutTarget, opts?: SetImageWrapTypeOptions): Command;

/**
 * Comment and Track Changes Commands
 *
 * PM commands for adding/removing comments and accepting/rejecting tracked changes.
 */

/**
 * Add a comment mark to the current selection.
 */
declare function addCommentMark(commentId: number): Command;
/**
 * Remove a comment mark by ID from the entire document.
 */
declare function removeCommentMark(commentId: number): Command;
/**
 * Accept a tracked change at the given range.
 * - Insertion: remove mark, keep text
 * - Deletion: remove mark AND text
 */
declare function acceptChange(from: number, to: number): Command;
/**
 * Reject a tracked change at the given range.
 * - Insertion: remove mark AND text
 * - Deletion: remove mark, keep text
 */
declare function rejectChange(from: number, to: number): Command;
/**
 * Accept all tracked changes in the document.
 */
declare function acceptAllChanges(): Command;
/**
 * Reject all tracked changes in the document.
 */
declare function rejectAllChanges(): Command;
interface ChangeRange {
    from: number;
    to: number;
    type: 'insertion' | 'deletion';
}
/**
 * Find the next tracked change after the given position.
 */
declare function findNextChange(state: EditorState, startPos: number): ChangeRange | null;
/**
 * Find the previous tracked change before the given position.
 */
declare function findPreviousChange(state: EditorState, startPos: number): ChangeRange | null;

export { ImageLayoutTarget, SetImageWrapTypeOptions, type SplitCellDialogConfig, acceptAllChanges, acceptChange, addCommentMark, findNextChange, findPreviousChange, getSplitCellDialogConfig, rejectAllChanges, rejectChange, removeCommentMark, setImageWrapType, splitActiveTableCell };
