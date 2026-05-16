import { c as ParagraphAlignment, L as LineSpacingRule, p as SpacingExplicit, B as BorderSpec, S as ShadingProperties, e as TabStop, T as TextFormatting, P as ParagraphFormatting } from './formatting-DUvml3AN.mjs';
import { aa as NumberFormat, S as SectionProperties } from './content-CJUi1DhU.mjs';
import { W as WrapType } from './wrapTypes-BFdv7kiv.mjs';

/**
 * Paragraph node attributes - maps to ParagraphFormatting
 */
interface ParagraphAttrs {
    paraId?: string;
    textId?: string;
    alignment?: ParagraphAlignment;
    spaceBefore?: number;
    spaceAfter?: number;
    lineSpacing?: number;
    lineSpacingRule?: LineSpacingRule;
    /** See ParagraphFormatting.spacingExplicit. */
    spacingExplicit?: SpacingExplicit;
    indentLeft?: number;
    indentRight?: number;
    indentFirstLine?: number;
    hangingIndent?: boolean;
    numPr?: {
        numId?: number;
        ilvl?: number;
    };
    /** List number format (decimal, lowerRoman, upperRoman, etc.) for CSS counter styling */
    listNumFmt?: NumberFormat;
    /** Whether this is a bullet list */
    listIsBullet?: boolean;
    /** Computed list marker text (e.g., "1.", "1.1.", "•") */
    listMarker?: string;
    /** Whether the list marker is hidden (w:vanish on numbering level rPr) */
    listMarkerHidden?: boolean;
    /** Marker font family from numbering level rPr */
    listMarkerFontFamily?: string;
    /** Marker font size from numbering level rPr, in points */
    listMarkerFontSize?: number;
    /**
     * NumberFormat for each level 0..ilvl (inclusive).
     * Lets toFlowBlocks resolve multi-level templates like "%1.%2." with
     * the correct format per token.
     */
    listLevelNumFmts?: NumberFormat[];
    /** See ListRendering.abstractNumId. */
    listAbstractNumId?: number;
    /** See ListRendering.startOverride. */
    listStartOverride?: number;
    styleId?: string;
    borders?: {
        top?: BorderSpec;
        bottom?: BorderSpec;
        left?: BorderSpec;
        right?: BorderSpec;
        between?: BorderSpec;
        bar?: BorderSpec;
    };
    shading?: ShadingProperties;
    tabs?: TabStop[];
    pageBreakBefore?: boolean;
    /**
     * Word's cached layout marker (`<w:lastRenderedPageBreak/>`). Treated like
     * `pageBreakBefore` for layout, kept as a separate attr so save+reload
     * preserves the marker at the same position Word recorded.
     */
    renderedPageBreakBefore?: boolean;
    keepNext?: boolean;
    keepLines?: boolean;
    /** Contextual spacing — suppress space between same-style paragraphs */
    contextualSpacing?: boolean;
    defaultTextFormatting?: TextFormatting;
    sectionBreakType?: 'nextPage' | 'continuous' | 'oddPage' | 'evenPage';
    bidi?: boolean;
    outlineLevel?: number;
    bookmarks?: Array<{
        id: number;
        name: string;
    }>;
    /** Original inline paragraph formatting from DOCX (pre-style-resolution).
     *  Used by fromProseDoc for lossless round-trip serialization. */
    _originalFormatting?: ParagraphFormatting;
    /** Full section properties for paragraphs that end a section.
     *  Used by layout engine for per-section column/page config and round-trip. */
    _sectionProperties?: SectionProperties;
}
/**
 * Image position for floating images (horizontal and vertical positioning)
 */
interface ImagePositionAttrs {
    horizontal?: {
        relativeTo?: string;
        posOffset?: number;
        align?: string;
    };
    vertical?: {
        relativeTo?: string;
        posOffset?: number;
        align?: string;
    };
}
/**
 * Image node attributes
 */
interface ImageAttrs {
    src: string;
    alt?: string;
    title?: string;
    /** Width in pixels (already converted from EMU) */
    width?: number;
    /** Height in pixels (already converted from EMU) */
    height?: number;
    rId?: string;
    /** Wrap type from DOCX: inline, square, tight, through, topAndBottom, behind, inFront */
    wrapType?: WrapType;
    /** Display mode for CSS: inline (flows with text), float (left/right float), block (centered) */
    displayMode?: 'inline' | 'float' | 'block';
    /** CSS float direction for floating images */
    cssFloat?: 'left' | 'right' | 'none';
    /** CSS transform string (rotation, flip) */
    transform?: string;
    /** Distance from text above (pixels) */
    distTop?: number;
    /** Distance from text below (pixels) */
    distBottom?: number;
    /** Distance from text left (pixels) */
    distLeft?: number;
    /** Distance from text right (pixels) */
    distRight?: number;
    /** Position for floating images (horizontal and vertical alignment) */
    position?: ImagePositionAttrs;
    /** Border width in pixels */
    borderWidth?: number;
    /** Border color as CSS color string */
    borderColor?: string;
    /** Border style (CSS border-style value) */
    borderStyle?: string;
    /** Wrap text setting from DOCX (left, right, bothSides, largest) for round-trip */
    wrapText?: string;
    /** Hyperlink URL for clickable image */
    hlinkHref?: string;
    /**
     * `wp:srcRect` crop fractions in [0, 1]. Each side is the fraction of the
     * source image that should be hidden. Renders as CSS `clip-path: inset(...)`.
     */
    cropTop?: number;
    cropRight?: number;
    cropBottom?: number;
    cropLeft?: number;
    /** `a:alphaModFix amt` mapped to CSS `opacity` in [0, 1]. */
    opacity?: number;
    /**
     * `wp:effectExtent` padding (pixels) — extra space reserved around the image
     * for shadows, glows, soft edges, etc. Applied as outer margin so the
     * effect isn't clipped by surrounding content.
     */
    effectExtentTop?: number;
    effectExtentBottom?: number;
    effectExtentLeft?: number;
    effectExtentRight?: number;
    /**
     * `wp:anchor layoutInCell`. Tri-state: true / false / undefined (= Word's
     * default "1"). Floating-only; round-tripped on save.
     */
    layoutInCell?: boolean;
    /** `wp:anchor allowOverlap`. Same tri-state convention as `layoutInCell`. */
    allowOverlap?: boolean;
}

export type { ImageAttrs as I, ParagraphAttrs as P };
