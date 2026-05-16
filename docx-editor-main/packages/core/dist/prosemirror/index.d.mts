import * as prosemirror_model from 'prosemirror-model';
export { ToProseDocOptions, createEmptyDoc, footnoteToProseDoc, fromProseDoc, headerFooterToProseDoc, toProseDoc, updateDocumentContent } from './conversion/index.mjs';
import { P as ParagraphFormatting, T as TextFormatting } from '../formatting-DUvml3AN.mjs';
import { a as StyleDefinitions, S as Style, D as DocDefaults } from '../styles-BWcFUNuF.mjs';
import { EditorState } from 'prosemirror-state';
export { TextSelection } from 'prosemirror-state';
export { S as SelectionChangeCallback, a as SelectionContext, c as createSelectionTrackerPlugin, e as extractSelectionContext, g as getSelectionContext, s as selectionTrackerKey } from '../selectionTracker-BntoFB5k.mjs';
export { F as FontFamilyAttrs, a as FontSizeAttrs, H as HyperlinkAttrs, T as TextColorAttrs, U as UnderlineAttrs, b as addColumnLeft, c as addColumnRight, d as addRowAbove, e as addRowBelow, f as addTabStop, g as alignCenter, h as alignJustify, i as alignLeft, j as alignRight, k as applyStyle, l as applyTableStyle, m as autoFitContents, n as clearFontFamily, o as clearFontSize, p as clearFormatting, q as clearHighlight, r as clearStyle, s as clearTextColor, t as decreaseIndent, u as decreaseListLevel, v as deleteColumn, w as deleteRow, x as deleteTable, y as distributeColumns, z as generateTOC, A as getHyperlinkAttrs, B as getListInfo, C as getMarkAttr, D as getParagraphAlignment, E as getParagraphBidi, G as getSelectedText, I as getStyleId, J as increaseIndent, K as increaseListLevel, L as insertHyperlink, M as insertPageBreak, N as insertTable, O as isHyperlinkActive, P as isInList, Q as isMarkActive, R as mergeCells, S as removeHyperlink, V as removeList, W as removeTabStop, X as removeTableBorders, Y as selectColumn, Z as selectRow, _ as selectTable, $ as setAlignment, a0 as setAllTableBorders, a1 as setCellBorder, a2 as setCellFillColor, a3 as setCellMargins, a4 as setCellTextDirection, a5 as setCellVerticalAlign, a6 as setFontFamily, a7 as setFontSize, a8 as setHighlight, a9 as setHyperlink, aa as setIndentFirstLine, ab as setIndentLeft, ac as setIndentRight, ad as setInsideTableBorders, ae as setLineSpacing, af as setLtr, ag as setOutsideTableBorders, ah as setRowHeight, ai as setRtl, aj as setTableBorderColor, ak as setTableBorderWidth, al as setTableBorders, am as setTableProperties, an as setTextColor, ao as splitCell, ap as toggleBold, aq as toggleBulletList, ar as toggleHeaderRow, as as toggleItalic, at as toggleNoWrap, au as toggleNumberedList, av as toggleStrike, aw as toggleSubscript, ax as toggleSuperscript, ay as toggleUnderline } from '../pageBreak-DfO3PV2c.mjs';
export { I as ImageAttrs, P as ParagraphAttrs } from '../nodes-C1YfcOWo.mjs';
export { f as findParagraphByParaId, a as findStartPosForParaId } from '../findParagraphByParaId-Maw_8M5D.mjs';
export { B as BorderPreset, T as TableContextInfo, g as getTableContext, i as isInTable } from '../TableExtension-IidooshA.mjs';
import '../types/document.mjs';
import '../content-CJUi1DhU.mjs';
import '../wrapTypes-BFdv7kiv.mjs';

declare const schema: prosemirror_model.Schema<any, any>;

/**
 * Style Resolver for ProseMirror Editor
 *
 * Resolves OOXML style definitions to final paragraph and run properties.
 * Handles the cascade:
 * 1. Document defaults (docDefaults)
 * 2. Normal style (if no explicit styleId)
 * 3. Style chain (basedOn inheritance - already resolved by styleParser)
 * 4. Inline properties
 *
 * Based on ECMA-376 style cascade rules.
 */

/**
 * Resolved style properties ready for rendering
 */
interface ResolvedParagraphStyle {
    /** Paragraph formatting (alignment, spacing, indentation, etc.) */
    paragraphFormatting?: ParagraphFormatting;
    /** Default run formatting from the style */
    runFormatting?: TextFormatting;
}
/**
 * StyleResolver provides efficient access to resolved style properties
 */
declare class StyleResolver {
    private readonly stylesById;
    private readonly docDefaults;
    private readonly defaultParagraphStyle;
    private readonly defaultTableStyle;
    private readonly defaultCharacterStyle;
    constructor(styleDefinitions: StyleDefinitions | undefined);
    /**
     * Get a style by ID
     */
    getStyle(styleId: string): Style | undefined;
    /**
     * Get all available paragraph styles (for toolbar dropdown)
     */
    getParagraphStyles(): Style[];
    /**
     * Whether a paragraph style with the given id is defined in the
     * document's `styles.xml`. Used by the agent toolkit to refuse
     * `set_paragraph_style({ styleId: 'NoSuchStyle' })` instead of
     * silently writing an invalid `<w:pStyle>` reference.
     */
    hasParagraphStyle(styleId: string): boolean;
    /**
     * Resolve paragraph style properties, including docDefaults cascade
     *
     * @param styleId - The style ID to resolve (e.g., 'Heading1', 'Normal')
     * @returns Resolved paragraph and run formatting
     */
    resolveParagraphStyle(styleId: string | undefined | null): ResolvedParagraphStyle;
    /**
     * Get all available table styles (for style gallery)
     */
    getTableStyles(): Style[];
    /**
     * Resolve run (character) style properties
     *
     * @param styleId - The character style ID to resolve
     * @returns Resolved text formatting
     */
    resolveRunStyle(styleId: string | undefined | null): TextFormatting | undefined;
    /**
     * Get a character style's own properties WITHOUT docDefaults.
     * Used when the caller already has docDefaults applied (e.g., from paragraph style resolution).
     * This prevents docDefault fonts from incorrectly overriding paragraph style fonts.
     */
    getRunStyleOwnProperties(styleId: string | undefined | null): TextFormatting | undefined;
    /**
     * Get document defaults
     */
    getDocDefaults(): DocDefaults | undefined;
    /**
     * Get default paragraph style (usually "Normal")
     */
    getDefaultParagraphStyle(): Style | undefined;
    /**
     * Get the default table style (the one marked `w:default="1"`).
     *
     * Per ECMA-376 §17.7.4.18, tables that don't specify a `w:tblStyle`
     * inherit from this style. The styleId varies by document language
     * ("Normal Table", "TableNormal", "Tabelanormal", etc.) — find it by
     * the parsed `default` flag, not by name.
     */
    getDefaultTableStyle(): Style | undefined;
    /**
     * Get the default character style (the one marked `w:default="1"`).
     *
     * Per ECMA-376 §17.7.4.18, runs without an explicit `w:rStyle` reference
     * inherit from this style. The styleId varies by document language
     * ("Default Paragraph Font", "FontePadrao", "Fontepargpadro" in
     * Portuguese fixtures, etc.) — find it by the parsed `default` flag.
     */
    getDefaultCharacterStyle(): Style | undefined;
    /**
     * Check if a style exists
     */
    hasStyle(styleId: string): boolean;
    private findDefaultStyle;
    private mergeStyleIntoResult;
    /**
     * Merge paragraph formatting (source overrides target)
     */
    private mergeParagraphFormatting;
    private mergeTextFormatting;
}
/**
 * Create a style resolver from document's style definitions
 */
declare function createStyleResolver(styleDefinitions: StyleDefinitions | undefined): StyleResolver;

/**
 * Selection State Utilities
 *
 * Extracts selection state from ProseMirror for toolbar integration.
 */

/**
 * Selection state for toolbar integration
 */
interface SelectionState {
    /** Whether there's an active selection (not just cursor) */
    hasSelection: boolean;
    /** Whether selection spans multiple paragraphs */
    isMultiParagraph: boolean;
    /** Current text formatting at selection/cursor */
    textFormatting: TextFormatting;
    /** Current paragraph formatting */
    paragraphFormatting: ParagraphFormatting;
    /** Current paragraph style ID (e.g., 'Heading1', 'Normal') */
    styleId: string | null;
    /** Start paragraph index */
    startParagraphIndex: number;
    /** End paragraph index */
    endParagraphIndex: number;
}
/**
 * Extract selection state from editor state.
 * Used by PagedEditor integration in DocxEditor for toolbar state.
 */
declare function extractSelectionState(state: EditorState): SelectionState | null;

export { type ResolvedParagraphStyle, type SelectionState, StyleResolver, createStyleResolver, extractSelectionState, schema };
