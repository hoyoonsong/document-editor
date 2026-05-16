import { Node } from 'prosemirror-model';
import { d as BorderStyle, b as FlowBlock, Y as TableBlock, a5 as TextRun, E as ParagraphBlock, N as ParagraphMeasure, F as Fragment, M as Measure, P as Page, $ as TableFragment, T as TableMeasure, L as Layout, m as FootnoteContent, a as PageMargins, t as ImageRun } from '../types-DXQh1EjL.mjs';
import { aa as NumberFormat, F as Footnote, m as HeaderFooter } from '../content-CJUi1DhU.mjs';
import { T as Theme, a as StyleDefinitions } from '../styles-BWcFUNuF.mjs';
import { HeaderFooterContent } from '../layout-painter/index.mjs';
import '../formatting-DUvml3AN.mjs';
import '../wrapTypes-BFdv7kiv.mjs';
import '../nodes-C1YfcOWo.mjs';
import '../ImageExtension-CYj1SVkB.mjs';

/**
 * ProseMirror to FlowBlock Converter
 *
 * Converts a ProseMirror document into FlowBlock[] for the layout engine.
 * Tracks pmStart/pmEnd positions for click-to-position mapping.
 */

/**
 * Options for the conversion.
 */
type ToFlowBlocksOptions = {
    /** Default font family. */
    defaultFont?: string;
    /** Default font size in points. */
    defaultSize?: number;
    /** Theme for resolving theme colors. */
    theme?: Theme | null;
    /** Page content height in pixels (pageHeight - marginTop - marginBottom). Images taller than this are scaled down to fit. */
    pageContentHeight?: number;
    /**
     * @internal Allocated by toFlowBlocks() and threaded through table /
     * text-box conversion so list numbering stays continuous across containers.
     * Keyed by abstractNumId when known (ECMA-376 §17.9.18: numIds sharing one
     * abstractNum share counter state); falls back to numId.
     */
    listCounters?: Map<number, number[]>;
    /**
     * @internal Tracks `${numId}:${ilvl}` pairs whose startOverride has already
     * been applied. Per ECMA-376 §17.9.27 the override fires the first time
     * each level of a numId is encountered, so a numId with overrides on
     * multiple ilvls fires each one independently.
     */
    listSeenNumIds?: Set<string>;
};
/**
 * Resolve an OOXML lvlText template like "%1.%2." against the counter stack
 * and per-level numFmt list (ECMA-376 §17.9.11).
 *
 * When a referenced counter has no value yet (e.g. "%2" referenced from a
 * level-0 paragraph), the placeholder AND the punctuation immediately
 * following it are dropped — matches Word's behavior so "%1.%2." renders
 * "1." rather than "1..".
 *
 * Exported for unit testing.
 */
declare function resolveListTemplate(template: string, counters: number[], levelNumFmts: NumberFormat[] | undefined): string;
/**
 * Reset the block ID counter (useful for testing).
 */
declare function resetBlockIdCounter(): void;
/**
 * Convert an OOXML BorderSpec to a layout-engine BorderStyle.
 * Shared by paragraph borders, cell borders, and header/footer borders.
 */
declare function convertBorderSpecToLayout(border: {
    style?: string;
    size?: number;
    space?: number;
    color?: {
        rgb?: string;
        themeColor?: string;
        themeTint?: string;
        themeShade?: string;
    };
}, theme?: Theme | null): BorderStyle | undefined;
/**
 * Convert a ProseMirror document to FlowBlock array.
 *
 * Walks the document tree, converting each node to the appropriate block type.
 * Tracks pmStart/pmEnd positions for each block for click-to-position mapping.
 */
declare function toFlowBlocks(doc: Node, options?: ToFlowBlocksOptions): FlowBlock[];

/**
 * @internal Helpers for resolving DOCX table-width metadata into pixel widths.
 */

/**
 * Resolve a DOCX width pair to pixels. `pct` values are 50ths of a percent
 * (ECMA-376 §17.18.111 — 5000 means 100%). `dxa` / `auto` / unset are twips.
 *
 * @internal
 */
declare function resolveTableWidthPx(value: number | undefined, widthType: string | undefined, parentWidth: number): number | undefined;
/** Total grid columns, derived from the widest row's accumulated colSpans. */
declare function countTableColumns(tableBlock: TableBlock): number;
/**
 * Make `columnWidths` exactly `colCount` long with every entry positive.
 * Missing trailing columns inherit the average of existing positives; zero
 * or negative entries split the leftover `targetWidth` evenly. Callers
 * scale down totals that exceed the target — this helper only fills gaps.
 */
declare function normalizeTableColumnWidths(columnWidths: number[], colCount: number, targetWidth: number): number[];

/**
 * Measurement container for text layout
 *
 * Uses HTML5 Canvas API to measure text runs and calculate typography metrics.
 * Canvas-based measurement is more accurate and performant than DOM-based approaches.
 *
 * Typography conventions (matching Word behavior):
 * - ascent ≈ fontSize * 0.8 (baseline to top)
 * - descent ≈ fontSize * 0.2 (baseline to bottom)
 * - lineHeight from font metrics (fontBoundingBoxAscent + fontBoundingBoxDescent),
 *   falling back to fontSize * 1.0 (OOXML spec default single spacing)
 */
/**
 * Font styling properties for measurement
 */
interface FontStyle {
    fontFamily?: string;
    fontSize?: number;
    bold?: boolean;
    italic?: boolean;
    letterSpacing?: number;
}
/**
 * Typography metrics for a font
 */
interface FontMetrics {
    fontSize: number;
    ascent: number;
    descent: number;
    lineHeight: number;
    fontFamily: string;
    /** OS/2 single-line ratio for OOXML line spacing calculation */
    singleLineRatio: number;
}
/**
 * Result of measuring a text string
 */
interface TextMeasurement {
    width: number;
    height: number;
    ascent: number;
    descent: number;
}
/**
 * Result of measuring a run of text
 */
interface RunMeasurement {
    width: number;
    charWidths: number[];
    metrics: FontMetrics;
}
/**
 * Get or create a canvas 2D context for text measurement
 */
declare function getCanvasContext(): CanvasRenderingContext2D;
/**
 * Reset the canvas context (useful for testing)
 */
declare function resetCanvasContext(): void;
/**
 * Build a CSS font string from styling properties
 *
 * Font sizes are in points and need to be converted to pixels for canvas.
 * 1pt = 96/72 px ≈ 1.333px at standard web DPI.
 *
 * Uses the font resolver to get category-appropriate fallback stacks
 * (serif fonts get serif fallbacks, sans-serif get sans-serif, etc.)
 * matching the same stacks used in rendering for consistent measurements.
 *
 * @example
 * buildFontString({ fontFamily: "Arial", fontSize: 12, bold: true })
 * // Returns: "bold 16px Arial, Arimo, Helvetica, sans-serif" (12pt = 16px)
 */
declare function buildFontString(style: FontStyle): string;
/**
 * Get typography metrics for a given font size and family
 *
 * Uses Canvas TextMetrics API when available for precise metrics,
 * falls back to ratio-based approximations.
 */
declare function getFontMetrics(style: FontStyle): FontMetrics;
/**
 * Measure the width of a text string with specific styling
 *
 * @param text - The text to measure
 * @param style - Font styling properties
 * @returns Width in pixels
 */
declare function measureTextWidth(text: string, style: FontStyle): number;
/**
 * Measure text and return full metrics
 */
declare function measureText(text: string, style: FontStyle): TextMeasurement;
/**
 * Measure a run of text and return per-character widths for click positioning
 *
 * @param text - The text to measure
 * @param style - Font styling properties
 * @returns Run measurement with width and per-character widths
 */
declare function measureRun(text: string, style: FontStyle): RunMeasurement;
/**
 * Find the character offset at a given X position within a text run
 *
 * @param x - X position relative to run start
 * @param charWidths - Per-character widths from measureRun
 * @returns Character offset (0-based index)
 */
declare function findCharacterAtX(x: number, charWidths: number[]): number;
/**
 * Get the X position of a character offset within a text run
 *
 * @param offset - Character offset (0-based index)
 * @param charWidths - Per-character widths from measureRun
 * @returns X position in pixels
 */
declare function getXForCharacter(offset: number, charWidths: number[]): number;
/**
 * Convert twips to pixels
 */
declare function twipsToPx(twips: number): number;
/**
 * Convert pixels to twips
 */
declare function pxToTwips(px: number): number;
/**
 * Convert points to pixels
 */
declare function ptToPx(pt: number): number;
/**
 * Convert pixels to points
 */
declare function pxToPt(px: number): number;
/**
 * Convert OOXML half-points to pixels
 * OOXML font sizes are in half-points (24 = 12pt)
 */
declare function halfPtToPx(halfPt: number): number;
/**
 * Convert pixels to OOXML half-points
 */
declare function pxToHalfPt(px: number): number;

/**
 * Paragraph measurement module
 *
 * Measures paragraph blocks and computes line breaking.
 * Converts runs into measured lines with typography metrics.
 */

/**
 * Floating image exclusion zone - describes an area where text cannot flow.
 * Used to calculate reduced line widths for text wrapping around floating images.
 */
interface FloatingImageZone {
    /** Left margin reduction (pixels from left edge) */
    leftMargin: number;
    /** Right margin reduction (pixels from right edge) */
    rightMargin: number;
    /** Top Y coordinate of the exclusion zone (pixels from paragraph start) */
    topY: number;
    /** Bottom Y coordinate of the exclusion zone (pixels from paragraph start) */
    bottomY: number;
}
/**
 * Options for paragraph measurement
 */
interface MeasureParagraphOptions {
    /** Floating image exclusion zones that affect line widths */
    floatingZones?: FloatingImageZone[];
    /** Y offset of this paragraph relative to the exclusion zones (default: 0) */
    paragraphYOffset?: number;
}
/**
 * Measure a paragraph block and compute line breaks
 *
 * @param block - The paragraph block to measure
 * @param maxWidth - Maximum available width for the paragraph
 * @param options - Optional measurement options (floating zones, Y offset)
 * @returns ParagraphMeasure with lines and total height
 */
declare function measureParagraph(block: ParagraphBlock, maxWidth: number, options?: MeasureParagraphOptions): ParagraphMeasure;
/**
 * Measure multiple paragraph blocks
 *
 * @param blocks - Array of paragraph blocks to measure
 * @param maxWidth - Maximum available width
 * @returns Array of ParagraphMeasure results
 */
declare function measureParagraphs(blocks: ParagraphBlock[], maxWidth: number): ParagraphMeasure[];
/**
 * Get per-character widths for a text run (for click positioning)
 *
 * @param run - The text run to measure
 * @returns Array of character widths
 */
declare function getRunCharWidths(run: TextRun): number[];

/**
 * Measurement Cache
 *
 * LRU cache for text width measurements and paragraph layout results.
 * Improves performance by avoiding repeated measurements of identical content.
 */

/**
 * Get cached text width or return undefined
 */
declare function getCachedTextWidth(text: string, font: string, letterSpacing?: number): number | undefined;
/**
 * Store text width in cache
 */
declare function setCachedTextWidth(text: string, font: string, letterSpacing: number, width: number): void;
/**
 * Clear the text width cache
 */
declare function clearTextWidthCache(): void;
/**
 * Set the maximum size of the text width cache
 */
declare function setTextCacheSize(size: number): void;
/**
 * Get current text width cache size
 */
declare function getTextCacheSize(): number;
/**
 * Cached font metrics entry
 */
interface FontMetricsEntry {
    ascent: number;
    descent: number;
    lineHeight: number;
}
/**
 * Get cached font metrics or return undefined
 */
declare function getCachedFontMetrics(fontFamily: string, fontSize: number, bold?: boolean, italic?: boolean): FontMetricsEntry | undefined;
/**
 * Store font metrics in cache
 */
declare function setCachedFontMetrics(fontFamily: string, fontSize: number, bold: boolean, italic: boolean, metrics: FontMetricsEntry): void;
/**
 * Clear the font metrics cache
 */
declare function clearFontMetricsCache(): void;
/**
 * Set the maximum size of the font metrics cache
 */
declare function setFontCacheSize(size: number): void;
/**
 * Get current font metrics cache size
 */
declare function getFontCacheSize(): number;
/**
 * Generate a simple hash for a paragraph block
 * Used as cache key to identify identical content
 */
declare function hashParagraphBlock(block: ParagraphBlock): string;
/**
 * Get cached paragraph measurement or return undefined
 */
declare function getCachedParagraphMeasure(block: ParagraphBlock, maxWidth: number): ParagraphMeasure | undefined;
/**
 * Store paragraph measurement in cache
 */
declare function setCachedParagraphMeasure(block: ParagraphBlock, maxWidth: number, measure: ParagraphMeasure): void;
/**
 * Clear the paragraph measure cache
 */
declare function clearParagraphMeasureCache(): void;
/**
 * Set the maximum size of the paragraph measure cache
 */
declare function setParagraphCacheSize(size: number): void;
/**
 * Get current paragraph measure cache size
 */
declare function getParagraphCacheSize(): number;
/**
 * Clear all measurement caches
 * Call when fonts change, page width changes, or for testing
 */
declare function clearAllCaches(): void;
/**
 * Get total size of all caches
 */
declare function getTotalCacheSize(): number;

/**
 * Hit Testing Utilities
 *
 * Maps click coordinates to pages, fragments, and document positions.
 * Used by the paged editor to translate user clicks into PM positions.
 */

/**
 * A 2D point in page coordinate space.
 */
type Point = {
    x: number;
    y: number;
};
/**
 * Result of hit-testing to find which page contains a point.
 */
type PageHit = {
    /** Index of the page (0-based). */
    pageIndex: number;
    /** The page that was hit. */
    page: Page;
    /** Y position relative to the page top. */
    pageY: number;
};
/**
 * Result of hit-testing to find which fragment contains a point.
 */
type FragmentHit = {
    /** The fragment that was hit. */
    fragment: Fragment;
    /** The corresponding flow block. */
    block: FlowBlock;
    /** The corresponding measurement. */
    measure: Measure;
    /** Page index (0-based). */
    pageIndex: number;
    /** Y position relative to the fragment top. */
    localY: number;
    /** X position relative to the fragment left. */
    localX: number;
};
/**
 * Result of hit-testing a table to find the cell.
 */
type TableCellHit = {
    /** The table fragment. */
    fragment: TableFragment;
    /** The table block. */
    block: TableBlock;
    /** The table measure. */
    measure: TableMeasure;
    /** Page index (0-based). */
    pageIndex: number;
    /** Row index (0-based). */
    rowIndex: number;
    /** Column index (0-based). */
    colIndex: number;
    /** Paragraph block within the cell (first one). */
    cellBlock?: ParagraphBlock;
    /** Paragraph measure within the cell. */
    cellMeasure?: ParagraphMeasure;
    /** X position relative to cell content area. */
    cellLocalX: number;
    /** Y position relative to cell content area. */
    cellLocalY: number;
};
/**
 * Hit-test pages to find which page contains a given Y coordinate.
 *
 * Pages are stacked vertically with optional gaps between them.
 * If the point is in a gap, returns the nearest page.
 *
 * @param layout - The layout containing pages.
 * @param point - The point to test (only Y is used for page lookup).
 * @returns PageHit if a page was found, null otherwise.
 */
declare function hitTestPage(layout: Layout, point: Point): PageHit | null;
/**
 * Calculate the Y offset of a page from the top of the document.
 */
declare function getPageTop(layout: Layout, pageIndex: number): number;
/**
 * Get the page index at a specific Y coordinate.
 * Returns null if the coordinate is outside all pages.
 */
declare function getPageIndexAtY(layout: Layout, y: number): number | null;
/**
 * Hit-test fragments on a page to find which fragment contains a point.
 *
 * Fragments are checked in visual order (sorted by Y then X).
 * Only considers paragraph and table fragments (not images for now).
 *
 * @param pageHit - The page hit result from hitTestPage.
 * @param blocks - All flow blocks in the document.
 * @param measures - All measurements corresponding to blocks.
 * @param pagePoint - Point in page-relative coordinates.
 * @returns FragmentHit if a fragment was found, null otherwise.
 */
declare function hitTestFragment(pageHit: PageHit, blocks: FlowBlock[], measures: Measure[], pagePoint: Point): FragmentHit | null;
/**
 * Hit-test to find image fragments (they may overlap other content).
 */
declare function hitTestImageFragment(pageHit: PageHit, blocks: FlowBlock[], measures: Measure[], pagePoint: Point): FragmentHit | null;
/**
 * Hit-test within a table fragment to find the specific cell.
 *
 * @param pageHit - The page hit result.
 * @param blocks - All flow blocks.
 * @param measures - All measurements.
 * @param pagePoint - Point in page-relative coordinates.
 * @returns TableCellHit if a table cell was found, null otherwise.
 */
declare function hitTestTableCell(pageHit: PageHit, blocks: FlowBlock[], measures: Measure[], pagePoint: Point): TableCellHit | null;
/**
 * Combined result of all hit testing.
 */
type HitTestResult = {
    /** Page that was hit. */
    pageHit: PageHit | null;
    /** Fragment that was hit (if any). */
    fragmentHit: FragmentHit | null;
    /** Table cell that was hit (if fragment is a table). */
    tableCellHit: TableCellHit | null;
};
/**
 * Perform complete hit testing from document coordinates to the most specific element.
 *
 * @param layout - The layout containing pages.
 * @param blocks - All flow blocks.
 * @param measures - All measurements.
 * @param point - Point in document coordinates (Y is cumulative from document top).
 * @returns Complete hit test result.
 */
declare function hitTest(layout: Layout, blocks: FlowBlock[], measures: Measure[], point: Point): HitTestResult;
/**
 * Get the total document height (all pages + gaps).
 */
declare function getTotalDocumentHeight(layout: Layout): number;
/**
 * Get Y coordinate to scroll to for a specific page.
 */
declare function getScrollYForPage(layout: Layout, pageIndex: number): number;
/**
 * Get page bounds (top and bottom Y coordinates).
 */
declare function getPageBounds(layout: Layout, pageIndex: number): {
    top: number;
    bottom: number;
} | null;

/**
 * Click-to-Position Mapping
 *
 * Maps click coordinates within a layout to ProseMirror document positions.
 * Uses geometry-based calculation with canvas text measurement for accuracy.
 *
 * The main entry point `clickToPosition` takes fragment hit data and local
 * coordinates and returns the PM position at the click point.
 */

/**
 * Result of click-to-position mapping.
 */
type PositionResult = {
    /** ProseMirror document position. */
    pmPosition: number;
    /** Character offset within the line (for debugging). */
    charOffset: number;
    /** Line index within the paragraph. */
    lineIndex: number;
};
/**
 * Map a click within a paragraph fragment to a PM position.
 *
 * @param fragmentHit - The fragment hit result from hitTestFragment.
 * @returns Position result, or null if mapping fails.
 */
declare function clickToPositionInParagraph(fragmentHit: FragmentHit): PositionResult | null;
/**
 * Map a click within a table cell to a PM position.
 *
 * @param tableCellHit - The table cell hit result from hitTestTableCell.
 * @returns PM position, or null if mapping fails.
 */
declare function clickToPositionInTableCell(tableCellHit: TableCellHit): number | null;
/**
 * Main entry point: Map a click to a PM position.
 *
 * This function takes the result of hit testing and returns the PM position.
 *
 * @param fragmentHit - Fragment hit from hitTestFragment.
 * @param tableCellHit - Optional table cell hit from hitTestTableCell.
 * @returns PM position, or null if mapping fails.
 */
declare function clickToPosition(fragmentHit: FragmentHit | null, tableCellHit?: TableCellHit | null): number | null;
/**
 * Map a PM position to X coordinates within a line (for caret positioning).
 *
 * @param block - The paragraph block.
 * @param measure - The paragraph measure.
 * @param pmPosition - The PM position to map.
 * @param fragmentWidth - Width of the fragment.
 * @returns X coordinate relative to fragment start, or null if not found.
 */
declare function positionToX(block: ParagraphBlock, measure: ParagraphMeasure, pmPosition: number, _fragmentWidth: number): {
    x: number;
    lineIndex: number;
} | null;
/**
 * Get the bounding rect for a PM position (for caret rendering).
 */
declare function getPositionRect(block: ParagraphBlock, measure: ParagraphMeasure, pmPosition: number, fragmentX: number, fragmentY: number, fragmentWidth: number, fromLine: number): {
    x: number;
    y: number;
    height: number;
} | null;

/**
 * DOM-based Click-to-Position Mapping
 *
 * Uses the browser's actual rendered DOM to find ProseMirror positions.
 * This is more accurate than geometry-based calculation because it uses
 * the browser's own text rendering with document.elementsFromPoint().
 *
 * DOM elements are tagged with data-pm-start and data-pm-end attributes,
 * enabling binary search to find exact character positions.
 */
/**
 * Find ProseMirror position from a click using DOM-based detection.
 *
 * @param container - The pages container element
 * @param clientX - Client X coordinate from mouse event
 * @param clientY - Client Y coordinate from mouse event
 * @param zoom - Current zoom level (default 1)
 * @returns ProseMirror position, or null if not found
 */
declare function clickToPositionDom(container: HTMLElement, clientX: number, clientY: number, zoom?: number): number | null;
/**
 * Get selection rectangles for a PM range using DOM-based detection.
 *
 * @param container - The pages container element
 * @param from - Start PM position
 * @param to - End PM position
 * @param overlayRect - Bounding rect of the selection overlay
 * @returns Array of selection rectangles in overlay coordinates
 */
interface DomSelectionRect {
    x: number;
    y: number;
    width: number;
    height: number;
    pageIndex: number;
}
declare function getSelectionRectsFromDom(container: HTMLElement, from: number, to: number, overlayRect: DOMRect): DomSelectionRect[];
/**
 * Get caret position from DOM for a PM position.
 *
 * @param container - The pages container element
 * @param pmPos - ProseMirror position
 * @param overlayRect - Bounding rect of the selection overlay
 * @returns Caret position in overlay coordinates, or null
 */
interface DomCaretPosition {
    x: number;
    y: number;
    height: number;
    pageIndex: number;
}
declare function getCaretPositionFromDom(container: HTMLElement, pmPos: number, overlayRect: DOMRect): DomCaretPosition | null;

/**
 * Selection Rectangles
 *
 * Converts ProseMirror selection ranges into screen rectangles for rendering
 * selection highlights and the caret cursor.
 *
 * The main function `selectionToRects` takes a PM range and returns an array
 * of rectangles that cover the selected text across all pages and fragments.
 */

/**
 * A rectangle representing part of a selection.
 */
type SelectionRect = {
    /** X coordinate in container space. */
    x: number;
    /** Y coordinate in container space. */
    y: number;
    /** Width of the rectangle. */
    width: number;
    /** Height of the rectangle (typically line height). */
    height: number;
    /** Page index (0-based). */
    pageIndex: number;
};
/**
 * Caret position for collapsed selection.
 */
type CaretPosition = {
    /** X coordinate in container space. */
    x: number;
    /** Y coordinate in container space. */
    y: number;
    /** Height of the caret (line height). */
    height: number;
    /** Page index (0-based). */
    pageIndex: number;
};
/**
 * Convert a ProseMirror selection range to screen rectangles.
 *
 * @param layout - The document layout.
 * @param blocks - All flow blocks.
 * @param measures - All measurements.
 * @param from - Start PM position.
 * @param to - End PM position.
 * @returns Array of rectangles covering the selection.
 */
declare function selectionToRects(layout: Layout, blocks: FlowBlock[], measures: Measure[], from: number, to: number): SelectionRect[];
/**
 * Get caret position for a collapsed selection.
 *
 * @param layout - The document layout.
 * @param blocks - All flow blocks.
 * @param measures - All measurements.
 * @param pmPosition - The PM position.
 * @returns Caret position, or null if not found.
 */
declare function getCaretPosition(layout: Layout, blocks: FlowBlock[], measures: Measure[], pmPosition: number): CaretPosition | null;
/**
 * Check if a selection spans multiple pages.
 *
 * @param rects - Selection rectangles.
 * @returns True if selection spans multiple pages.
 */
declare function isMultiPageSelection(rects: SelectionRect[]): boolean;
/**
 * Get selection rectangles grouped by page.
 *
 * @param rects - Selection rectangles.
 * @returns Map of page index to rectangles on that page.
 */
declare function groupRectsByPage(rects: SelectionRect[]): Map<number, SelectionRect[]>;

/**
 * Footnote Layout Utilities
 *
 * Footnote/endnote rendering pipeline plus page-mapping helpers:
 * - scanning FlowBlocks for footnote references and their PM positions
 * - mapping references to the page that ends up containing them
 * - converting a Footnote → FootnoteContent via the body pipeline
 *   (footnoteToProseDoc → toFlowBlocks → caller-supplied measureBlocks)
 * - reserving per-page footnote area heights for layout
 *
 * Everything that's pure OOXML / FlowBlock semantics lives here so the
 * React, Vue, and any future adapters can share the conversion logic
 * and just supply their own measurement function (which depends on
 * platform-specific Canvas/font metrics).
 */

/**
 * Scan FlowBlocks for runs with footnoteRefId set.
 * Returns a list of { footnoteId, pmPos } in document order.
 */
declare function collectFootnoteRefs(blocks: FlowBlock[]): Array<{
    footnoteId: number;
    pmPos: number;
}>;
/**
 * After layout, determine which footnotes appear on which pages.
 * Checks each page's fragments to see if any footnoteRef PM positions fall within.
 *
 * Returns Map<pageNumber, footnoteId[]> in document order.
 */
declare function mapFootnotesToPages(pages: Page[], footnoteRefs: Array<{
    footnoteId: number;
    pmPos: number;
}>): Map<number, number[]>;
/**
 * Footnote-specific block normalization. Mirrors the spirit of
 * `normalizeHeaderFooterMeasureBlocks`: post-process the body-pipeline
 * output for a single footnote so it carries the correct visual prefix
 * (its display number, rendered as a superscript) and a default 8pt font
 * for any run that didn't specify a size.
 *
 * The displayNumber is prepended onto the FIRST paragraph as a fresh
 * superscript text run — visually matches Word's footnote numbering
 * without disturbing the authored runs.
 *
 * Exported for callers that want to compose their own conversion
 * pipeline; `convertFootnoteToContent` calls it as part of its flow.
 */
declare function applyFootnotePresentation(blocks: FlowBlock[], displayNumber: number): FlowBlock[];
/**
 * Adapter-supplied block measurement function. The caller (React /
 * Vue / etc.) supplies its platform's measure routine — at minimum
 * paragraph + table + image + textBox — so this core helper stays
 * Canvas-free.
 */
type MeasureBlocksFn = (blocks: FlowBlock[], contentWidth: number) => Measure[];
/**
 * Options for {@link convertFootnoteToContent}.
 */
type ConvertFootnoteOptions = {
    /** The document's parsed style definitions, threaded into the body pipeline. */
    styles?: StyleDefinitions | null;
    /** Theme for resolving themed fills / fonts inside the footnote. */
    theme?: Theme | null;
    /** Measure callback supplied by the rendering adapter. */
    measureBlocks: MeasureBlocksFn;
};
/**
 * Convert a Footnote to renderable FootnoteContent via the body pipeline:
 * `footnoteToProseDoc → toFlowBlocks → applyFootnotePresentation →
 * measureBlocks`. Pre-PR (#378) this lived in a hand-rolled shadow stack
 * that silently dropped non-paragraph content; routing through the body
 * pipeline gives footnotes full block-kind support — paragraph + table
 * + image + textBox + fields.
 */
declare function convertFootnoteToContent(footnote: Footnote, displayNumber: number, contentWidth: number, options: ConvertFootnoteOptions): FootnoteContent;
/**
 * Build footnote content for all footnotes referenced in the document.
 * Display numbers are assigned by first-appearance order (the same way
 * Word renders them).
 */
declare function buildFootnoteContentMap(footnotes: Footnote[], footnoteRefs: Array<{
    footnoteId: number;
}>, contentWidth: number, options: ConvertFootnoteOptions): Map<number, FootnoteContent>;
/**
 * Calculate per-page footnote reserved heights.
 * Returns Map<pageNumber, reservedHeight>.
 */
declare function calculateFootnoteReservedHeights(pageFootnoteMap: Map<number, number[]>, footnoteContentMap: Map<number, {
    height: number;
}>): Map<number, number>;

/**
 * Header / Footer Layout Utilities
 *
 * The header/footer rendering pipeline lives here so any rendering adapter
 * (React, Vue, etc.) can share the conversion logic and just supply its
 * platform-specific {@link MeasureBlocksFn}. Mirrors the footnote pipeline
 * in `footnoteLayout.ts`.
 *
 * Pipeline:
 *   HF.content → headerFooterToProseDoc → toFlowBlocks
 *     → measureBlocks (caller-supplied, Canvas-aware)
 *     → HeaderFooterContent (blocks, measures, height, visualTop/Bottom)
 *
 * The render side uses the ORIGINAL block list (full data: floating images,
 * inherited spacing). Measurement uses a normalized copy from
 * {@link normalizeHeaderFooterMeasureBlocks} that drops things Word does
 * not visually account for in HF height (floating images, style-inherited
 * spacing) and zeroes the canonical trailing-empty-paragraph-after-table.
 */

type HeaderFooterMetrics = {
    section: 'header' | 'footer';
    pageSize: {
        w: number;
        h: number;
    };
    margins: PageMargins;
};
declare function normalizeHeaderFooterMeasureBlocks(blocks: FlowBlock[]): FlowBlock[];
declare function resolveHeaderFooterVisualTop(run: ImageRun, paragraphY: number, flowHeight: number, metrics: HeaderFooterMetrics): number;
declare function calculateHeaderFooterVisualBounds(blocks: FlowBlock[], measures: Measure[], flowHeight: number, metrics: HeaderFooterMetrics): {
    visualTop: number;
    visualBottom: number;
};
type ConvertHeaderFooterOptions = {
    styles?: StyleDefinitions | null;
    theme?: Theme | null;
    measureBlocks: MeasureBlocksFn;
};
/**
 * Convert HeaderFooter (document type) to HeaderFooterContent (render type).
 *
 * Routes through the same pipeline as the body: HF.content →
 * headerFooterToProseDoc → toFlowBlocks → measureBlocks. The inline editor
 * uses the same conversion chain, so block support (paragraph, table, image,
 * textBox, fields) and the inline editor's content stay in lockstep.
 */
declare function convertHeaderFooterToContent(headerFooter: HeaderFooter | null | undefined, contentWidth: number, metrics: HeaderFooterMetrics, options: ConvertHeaderFooterOptions): HeaderFooterContent | undefined;

/**
 * Table-insert "+" hover hit-test.
 *
 * Pure DOM logic for the floating row/column insert button that shows
 * when the mouse is near the left or top edge of a layout table. Lives
 * in core so React + Vue + any future adapter can share the hit-test
 * and just wire up their own UI rendering of the button.
 *
 * The function is gated by `hfEditMode`: tables in inactive HF/body
 * regions don't surface the affordance. A header table only matches
 * when the user is editing the header; a body table only matches when
 * not in any HF edit mode.
 */
declare const TABLE_INSERT_EDGE_PROXIMITY = 30;
declare const TABLE_INSERT_HIDE_DELAY_MS = 200;
type TableInsertHoverHit = {
    type: 'row' | 'column';
    /** Client-coordinate anchor for the button. Caller converts to its UI frame. */
    clientX: number;
    clientY: number;
    /** PM position of the cell the button targets. */
    cellPmPos: number;
};
type TableInsertHoverInput = {
    mouseX: number;
    mouseY: number;
    pagesContainer: HTMLElement;
    /** Element under the cursor at the time of the event (e.target). */
    target: HTMLElement;
    hfEditMode: 'header' | 'footer' | null;
    /** Override edge proximity in pixels (defaults to TABLE_INSERT_EDGE_PROXIMITY). */
    edgeProximity?: number;
};
/**
 * Detect whether a mousemove should surface a row/column insert "+" button.
 *
 * Returns the button anchor + target cell PM position, or `null` if the
 * mouse isn't near a row's left edge or a column's top edge — or if the
 * relevant table belongs to an inactive HF/body region.
 */
declare function detectTableInsertHover(input: TableInsertHoverInput): TableInsertHoverHit | null;

/**
 * Body-scoped DOM lookups for `data-pm-start` / `data-pm-end` markers.
 *
 * Headers and footers are parsed via a separate ProseMirror document
 * (see `convertHeaderFooterToContent`), so HF runs end up with PM
 * positions that overlap body PM positions. Any container-level
 * `querySelector(...)` that doesn't restrict to `.layout-page-content`
 * will match both trees and produce wrong results: phantom selection
 * rectangles in headers, scroll-restore latching onto an HF span,
 * caret resolution returning an HF position, etc.
 *
 * These helpers centralize the body-only scope so call sites can't
 * forget the prefix. The match for HF lookups is `.layout-page-header`
 * / `.layout-page-footer`; HF call sites should write their own queries
 * scoped to those classes.
 */
/**
 * All body-tree run spans carrying both `data-pm-start` and `data-pm-end`.
 *
 * This is the workhorse for caret resolution and selection-rect painting.
 */
declare function findBodyPmSpans(container: ParentNode): HTMLElement[];
/**
 * All body-tree empty-paragraph runs. Used as a caret fallback when a
 * paragraph has no painted text spans.
 */
declare function findBodyEmptyRuns(container: ParentNode): HTMLElement[];
/**
 * All body-tree elements carrying a `data-pm-start` attribute.
 *
 * Includes paragraph elements as well as run spans, which is what scroll-
 * anchor recovery needs. Distinct from {@link findBodyPmSpans}, which
 * filters down to run spans only.
 */
declare function findBodyPmAnchors(container: ParentNode): HTMLElement[];
/**
 * First body-tree element whose `data-pm-start` exactly matches `pmStart`.
 *
 * Used for scroll anchors and image `NodeSelection` resolution where the
 * caller already knows the exact PM position it wants to find. Returns
 * `null` for non-finite inputs so callers don't need to guard.
 */
declare function findBodyPmAnchor(container: ParentNode, pmStart: number): HTMLElement | null;

export { type CaretPosition, type ConvertFootnoteOptions, type ConvertHeaderFooterOptions, type DomCaretPosition, type DomSelectionRect, type FloatingImageZone, type FontMetrics, type FontStyle, type FragmentHit, type HeaderFooterMetrics, type HitTestResult, type MeasureBlocksFn, type MeasureParagraphOptions, type PageHit, type Point, type PositionResult, type RunMeasurement, type SelectionRect, TABLE_INSERT_EDGE_PROXIMITY, TABLE_INSERT_HIDE_DELAY_MS, type TableCellHit, type TableInsertHoverHit, type TableInsertHoverInput, type TextMeasurement, type ToFlowBlocksOptions, applyFootnotePresentation, buildFontString, buildFootnoteContentMap, calculateFootnoteReservedHeights, calculateHeaderFooterVisualBounds, clearAllCaches, clearFontMetricsCache, clearParagraphMeasureCache, clearTextWidthCache, clickToPosition, clickToPositionDom, clickToPositionInParagraph, clickToPositionInTableCell, collectFootnoteRefs, convertBorderSpecToLayout, convertFootnoteToContent, convertHeaderFooterToContent, countTableColumns, detectTableInsertHover, findBodyEmptyRuns, findBodyPmAnchor, findBodyPmAnchors, findBodyPmSpans, findCharacterAtX, getCachedFontMetrics, getCachedParagraphMeasure, getCachedTextWidth, getCanvasContext, getCaretPosition, getCaretPositionFromDom, getFontCacheSize, getFontMetrics, getPageBounds, getPageIndexAtY, getPageTop, getParagraphCacheSize, getPositionRect, getRunCharWidths, getScrollYForPage, getSelectionRectsFromDom, getTextCacheSize, getTotalCacheSize, getTotalDocumentHeight, getXForCharacter, groupRectsByPage, halfPtToPx, hashParagraphBlock, hitTest, hitTestFragment, hitTestImageFragment, hitTestPage, hitTestTableCell, isMultiPageSelection, mapFootnotesToPages, measureParagraph, measureParagraphs, measureRun, measureText, measureTextWidth, clickToPositionDom as mouseToPosition, normalizeHeaderFooterMeasureBlocks, normalizeTableColumnWidths, positionToX, ptToPx, pxToHalfPt, pxToPt, pxToTwips, resetBlockIdCounter, resetCanvasContext, resolveHeaderFooterVisualTop, resolveListTemplate, resolveTableWidthPx, selectionToRects, setCachedFontMetrics, setCachedParagraphMeasure, setCachedTextWidth, setFontCacheSize, setParagraphCacheSize, setTextCacheSize, toFlowBlocks, twipsToPx };
