import { Command, EditorState, Transaction } from 'prosemirror-state';
import { MarkType } from 'prosemirror-model';
import { o as ThemeColorSlot, U as UnderlineStyle, P as ParagraphFormatting, T as TextFormatting, c as ParagraphAlignment, f as TabStopAlignment, d as TabLeader, L as LineSpacingRule } from './formatting-DUvml3AN.mjs';
import { B as BorderPreset } from './TableExtension-IidooshA.mjs';

/**
 * ProseMirror Mark Type Interfaces
 *
 * Type definitions for mark attributes used by conversion modules,
 * extensions, and other consumers. MarkSpec definitions have moved
 * to the extension system (extensions/marks/).
 */

/**
 * Text color mark attributes
 */
interface TextColorAttrs {
    rgb?: string;
    themeColor?: ThemeColorSlot;
    themeTint?: string;
    themeShade?: string;
}
/**
 * Underline mark attributes
 */
interface UnderlineAttrs {
    style?: UnderlineStyle;
    color?: TextColorAttrs;
}
/**
 * Font size mark attributes
 */
interface FontSizeAttrs {
    size: number;
}
/**
 * Font family mark attributes
 */
interface FontFamilyAttrs {
    ascii?: string;
    hAnsi?: string;
    eastAsia?: string;
    cs?: string;
    asciiTheme?: string;
    hAnsiTheme?: string;
    eastAsiaTheme?: string;
    csTheme?: string;
}
/**
 * Hyperlink mark attributes
 */
interface HyperlinkAttrs {
    href: string;
    tooltip?: string;
    rId?: string;
}

/**
 * Shared mark utility functions
 *
 * setMark, removeMark, isMarkActive, getMarkAttr, marksToTextFormatting, textFormattingToMarks, clearFormatting
 */

/**
 * Check if a mark is active in the current selection
 */
declare function isMarkActive(state: EditorState, markType: MarkType, attrs?: Record<string, unknown>): boolean;
/**
 * Get the current value of a mark attribute
 */
declare function getMarkAttr(state: EditorState, markType: MarkType, attr: string): unknown | null;
/**
 * Clear all text formatting (remove all marks)
 */
declare const clearFormatting: Command;
/**
 * Create a command that sets a mark on the selection
 */
declare function createSetMarkCommand(markType: MarkType, attrs?: Record<string, unknown>): Command;
/**
 * Create a command that removes a mark from the selection
 */
declare function createRemoveMarkCommand(markType: MarkType): Command;

declare function isHyperlinkActive(state: EditorState): boolean;
declare function getHyperlinkAttrs(state: EditorState): {
    href: string;
    tooltip?: string;
} | null;
declare function getSelectedText(state: EditorState): string;

/**
 * Text Formatting Commands — thin re-exports from extension system
 *
 * Toggle marks, set marks, clear formatting, hyperlinks.
 * All implementations live in extensions/marks/; this file re-exports
 * for backward compatibility.
 */

declare const toggleBold: Command;
declare const toggleItalic: Command;
declare const toggleUnderline: Command;
declare const toggleStrike: Command;
declare const toggleSuperscript: Command;
declare const toggleSubscript: Command;
declare function setTextColor(attrs: TextColorAttrs): Command;
declare const clearTextColor: Command;
declare function setHighlight(color: string): Command;
declare const clearHighlight: Command;
declare function setFontSize(size: number): Command;
declare const clearFontSize: Command;
declare function setFontFamily(fontName: string): Command;
declare const clearFontFamily: Command;
declare function setUnderlineStyle(style: string, color?: TextColorAttrs): Command;
declare function setHyperlink(href: string, tooltip?: string): Command;
declare const removeHyperlink: Command;
declare function insertHyperlink(text: string, href: string, tooltip?: string): Command;

interface ResolvedStyleAttrs {
    paragraphFormatting?: ParagraphFormatting;
    runFormatting?: TextFormatting;
}
declare function getParagraphAlignment(state: EditorState): ParagraphAlignment | null;
declare function getStyleId(state: EditorState): string | null;
declare function getParagraphBidi(state: EditorState): boolean;

declare function isInList(state: EditorState): boolean;
declare function getListInfo(state: EditorState): {
    numId: number;
    ilvl: number;
} | null;

/**
 * Paragraph Formatting Commands — thin re-exports from extension system
 *
 * Alignment, line spacing, indentation, lists, paragraph styles.
 * All implementations live in extensions/; this file re-exports
 * for backward compatibility.
 */

declare function setAlignment(alignment: ParagraphAlignment): Command;
declare const alignLeft: Command;
declare const alignCenter: Command;
declare const alignRight: Command;
declare const alignJustify: Command;
declare function setLineSpacing(value: number, rule?: LineSpacingRule): Command;
declare const singleSpacing: Command;
declare const oneAndHalfSpacing: Command;
declare const doubleSpacing: Command;
declare function increaseIndent(amount?: number): Command;
declare function decreaseIndent(amount?: number): Command;
declare function setIndentLeft(twips: number): Command;
declare function setIndentRight(twips: number): Command;
declare function setIndentFirstLine(twips: number, hanging?: boolean): Command;
declare const toggleBulletList: Command;
declare const toggleNumberedList: Command;
declare const increaseListLevel: Command;
declare const decreaseListLevel: Command;
declare const removeList: Command;
declare function setSpaceBefore(twips: number): Command;
declare function setSpaceAfter(twips: number): Command;
declare function applyStyle(styleId: string, resolvedAttrs?: ResolvedStyleAttrs): Command;
declare const clearStyle: Command;
declare function addTabStop(position: number, alignment?: TabStopAlignment, leader?: TabLeader): Command;
declare function removeTabStop(position: number): Command;
declare const setRtl: Command;
declare const setLtr: Command;
declare const generateTOC: Command;

declare function insertTable(rows: number, cols: number): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function addRowAbove(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
declare function addRowBelow(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
declare function deleteRow(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
declare function addColumnLeft(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
declare function addColumnRight(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
declare function deleteColumn(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
declare function deleteTable(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
declare function selectTable(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
declare function selectRow(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
declare function selectColumn(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
declare function mergeCells(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
declare function splitCell(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;

declare function setCellBorder(side: 'top' | 'bottom' | 'left' | 'right' | 'all', spec: {
    style: string;
    size?: number;
    color?: {
        rgb: string;
    };
} | null, clearOthers?: boolean): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function setTableBorders(preset: BorderPreset, borderSpec?: {
    style: string;
    size: number;
    color: {
        rgb: string;
    };
}): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function removeTableBorders(state: EditorState, dispatch?: (tr: Transaction) => void): boolean;
declare function setAllTableBorders(state: EditorState, dispatch?: (tr: Transaction) => void, borderSpec?: {
    style: string;
    size: number;
    color: {
        rgb: string;
    };
}): boolean;
declare function setOutsideTableBorders(state: EditorState, dispatch?: (tr: Transaction) => void, borderSpec?: {
    style: string;
    size: number;
    color: {
        rgb: string;
    };
}): boolean;
declare function setInsideTableBorders(state: EditorState, dispatch?: (tr: Transaction) => void, borderSpec?: {
    style: string;
    size: number;
    color: {
        rgb: string;
    };
}): boolean;
declare function setCellVerticalAlign(align: 'top' | 'center' | 'bottom'): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function setCellMargins(margins: {
    top?: number;
    bottom?: number;
    left?: number;
    right?: number;
}): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function setCellTextDirection(direction: string | null): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function toggleNoWrap(): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function setRowHeight(height: number | null, rule?: 'auto' | 'atLeast' | 'exact'): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function toggleHeaderRow(): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function distributeColumns(): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function autoFitContents(): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function setTableProperties(props: {
    width?: number | null;
    widthType?: string | null;
    justification?: 'left' | 'center' | 'right' | null;
}): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function applyTableStyle(styleData: {
    styleId: string;
    tableBorders?: Record<string, unknown>;
    conditionals?: Record<string, unknown>;
    look?: Record<string, boolean>;
}): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function setCellFillColor(color: string | null): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function setTableBorderColor(color: string): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;
declare function setTableBorderWidth(size: number): (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;

/**
 * Page Break Commands
 */

/**
 * Insert a page break at the current cursor position.
 * Always ensures a paragraph follows the page break and places the cursor there.
 */
declare const insertPageBreak: Command;

export { setAlignment as $, getHyperlinkAttrs as A, getListInfo as B, getMarkAttr as C, getParagraphAlignment as D, getParagraphBidi as E, type FontFamilyAttrs as F, getSelectedText as G, type HyperlinkAttrs as H, getStyleId as I, increaseIndent as J, increaseListLevel as K, insertHyperlink as L, insertPageBreak as M, insertTable as N, isHyperlinkActive as O, isInList as P, isMarkActive as Q, mergeCells as R, removeHyperlink as S, type TextColorAttrs as T, type UnderlineAttrs as U, removeList as V, removeTabStop as W, removeTableBorders as X, selectColumn as Y, selectRow as Z, selectTable as _, type FontSizeAttrs as a, setAllTableBorders as a0, setCellBorder as a1, setCellFillColor as a2, setCellMargins as a3, setCellTextDirection as a4, setCellVerticalAlign as a5, setFontFamily as a6, setFontSize as a7, setHighlight as a8, setHyperlink as a9, createRemoveMarkCommand as aA, createSetMarkCommand as aB, doubleSpacing as aC, oneAndHalfSpacing as aD, setSpaceAfter as aE, setSpaceBefore as aF, setUnderlineStyle as aG, singleSpacing as aH, setIndentFirstLine as aa, setIndentLeft as ab, setIndentRight as ac, setInsideTableBorders as ad, setLineSpacing as ae, setLtr as af, setOutsideTableBorders as ag, setRowHeight as ah, setRtl as ai, setTableBorderColor as aj, setTableBorderWidth as ak, setTableBorders as al, setTableProperties as am, setTextColor as an, splitCell as ao, toggleBold as ap, toggleBulletList as aq, toggleHeaderRow as ar, toggleItalic as as, toggleNoWrap as at, toggleNumberedList as au, toggleStrike as av, toggleSubscript as aw, toggleSuperscript as ax, toggleUnderline as ay, type ResolvedStyleAttrs as az, addColumnLeft as b, addColumnRight as c, addRowAbove as d, addRowBelow as e, addTabStop as f, alignCenter as g, alignJustify as h, alignLeft as i, alignRight as j, applyStyle as k, applyTableStyle as l, autoFitContents as m, clearFontFamily as n, clearFontSize as o, clearFormatting as p, clearHighlight as q, clearStyle as r, clearTextColor as s, decreaseIndent as t, decreaseListLevel as u, deleteColumn as v, deleteRow as w, deleteTable as x, distributeColumns as y, generateTOC as z };
