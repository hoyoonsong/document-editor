export { B as BorderSpec, C as CellMargins, a as ColorValue, b as ConditionalFormatStyle, E as EmphasisMark, F as FloatingTableProperties, L as LineSpacingRule, c as ParagraphAlignment, P as ParagraphFormatting, S as ShadingProperties, d as TabLeader, e as TabStop, f as TabStopAlignment, g as TableBorders, h as TableCellFormatting, i as TableFormatting, j as TableLook, k as TableMeasurement, l as TableRowFormatting, m as TableWidthType, n as TextEffect, T as TextFormatting, o as ThemeColorSlot, U as UnderlineStyle } from '../formatting-DUvml3AN.mjs';
import { c as DocumentBody, N as NumberingDefinitions, F as Footnote, E as Endnote, m as HeaderFooter } from '../content-CJUi1DhU.mjs';
export { A as AbstractNumbering, B as BlockContent, n as BlockSdt, o as BookmarkEnd, p as BookmarkStart, q as BreakContent, r as Column, C as Comment, a as CommentRangeEnd, b as CommentRangeStart, s as ComplexField, D as Deletion, t as DrawingContent, u as EndnotePosition, v as EndnoteProperties, w as Field, x as FieldCharContent, y as FieldType, z as FooterReference, G as FootnotePosition, J as FootnoteProperties, K as HeaderFooterType, O as HeaderReference, H as Hyperlink, I as Image, Q as ImageCrop, U as ImagePadding, V as ImagePosition, W as ImageSize, X as ImageTransform, Y as ImageWrap, Z as InlineSdt, d as Insertion, _ as InstrTextContent, $ as LevelSuffix, a0 as LineNumberRestart, L as ListLevel, a1 as ListRendering, a2 as MathEquation, M as MoveFrom, a3 as MoveFromRangeEnd, a4 as MoveFromRangeStart, e as MoveTo, a5 as MoveToRangeEnd, a6 as MoveToRangeStart, a7 as NoBreakHyphenContent, a8 as NoteNumberRestart, a9 as NoteReferenceContent, aa as NumberFormat, ab as NumberingInstance, ac as PageOrientation, P as Paragraph, f as ParagraphContent, ad as ParagraphPropertyChange, ae as PropertyChangeInfo, R as Run, g as RunContent, af as RunPropertyChange, ag as SdtProperties, ah as SdtType, ai as Section, S as SectionProperties, aj as SectionStart, ak as Shape, al as ShapeContent, am as ShapeFill, an as ShapeOutline, ao as ShapeTextBody, ap as ShapeType, aq as SimpleField, ar as SoftHyphenContent, as as SymbolContent, at as TabContent, T as Table, h as TableCell, au as TableCellPropertyChange, av as TablePropertyChange, i as TableRow, aw as TableRowPropertyChange, ax as TableStructuralChangeInfo, ay as TextBox, j as TextContent, k as TrackedChangeInfo, l as TrackedRunChange, az as VerticalAlign } from '../content-CJUi1DhU.mjs';
import { a as StyleDefinitions, T as Theme, F as FontTable, b as RelationshipMap, M as MediaFile } from '../styles-BWcFUNuF.mjs';
export { D as DocDefaults, c as FontInfo, R as Relationship, d as RelationshipType, S as Style, e as StyleType, f as ThemeColorScheme, g as ThemeFont, h as ThemeFontScheme } from '../styles-BWcFUNuF.mjs';
import '../wrapTypes-BFdv7kiv.mjs';

/**
 * Comprehensive TypeScript types for full DOCX document representation
 *
 * This barrel file re-exports all types from the split modules.
 * Existing imports from './types/document' continue to work unchanged.
 *
 * Module structure:
 * - colors.ts      — Color primitives, borders, shading
 * - formatting.ts  — Text, paragraph, and table formatting properties
 * - lists.ts       — Numbering and list definitions
 * - content.ts     — Content model (runs, images, shapes, tables, paragraphs, sections)
 * - styles.ts      — Styles, theme, fonts, relationships, media
 */

/**
 * Complete DOCX package structure
 */
interface DocxPackage {
    /** Document body */
    document: DocumentBody;
    /** Style definitions */
    styles?: StyleDefinitions;
    /** Theme */
    theme?: Theme;
    /** Numbering definitions */
    numbering?: NumberingDefinitions;
    /** Font table */
    fontTable?: FontTable;
    /** Footnotes */
    footnotes?: Footnote[];
    /** Endnotes */
    endnotes?: Endnote[];
    /** Headers by relationship ID */
    headers?: Map<string, HeaderFooter>;
    /** Footers by relationship ID */
    footers?: Map<string, HeaderFooter>;
    /** Document relationships */
    relationships?: RelationshipMap;
    /** Media files */
    media?: Map<string, MediaFile>;
    /** Document properties */
    properties?: {
        title?: string;
        subject?: string;
        creator?: string;
        keywords?: string;
        description?: string;
        lastModifiedBy?: string;
        revision?: number;
        created?: Date;
        modified?: Date;
    };
}
/**
 * Complete parsed DOCX document
 */
interface Document {
    /** DOCX package with all parsed content */
    package: DocxPackage;
    /** Original ArrayBuffer for round-trip */
    originalBuffer?: ArrayBuffer;
    /** Detected template variables ({{...}}) */
    templateVariables?: string[];
    /** Parsing warnings/errors */
    warnings?: string[];
}

export { type Document, DocumentBody, type DocxPackage, Endnote, FontTable, Footnote, HeaderFooter, MediaFile, NumberingDefinitions, RelationshipMap, StyleDefinitions, Theme };
