import { Node } from 'prosemirror-model';
import { Document } from '../../types/document.mjs';
import { a as StyleDefinitions, T as Theme } from '../../styles-BWcFUNuF.mjs';
import { P as Paragraph, T as Table } from '../../content-CJUi1DhU.mjs';
import '../../formatting-DUvml3AN.mjs';
import '../../wrapTypes-BFdv7kiv.mjs';

/**
 * Document to ProseMirror Conversion
 *
 * Converts our Document type (from DOCX parsing) to a ProseMirror document.
 * Preserves all formatting attributes for round-trip fidelity.
 *
 * Style Resolution:
 * When styles are provided, paragraph properties are resolved from the style chain:
 * - Document defaults (docDefaults)
 * - Normal style (if no explicit styleId)
 * - Style chain (basedOn inheritance)
 * - Inline properties (highest priority)
 */

/**
 * Options for document conversion
 */
interface ToProseDocOptions {
    /** Style definitions for resolving paragraph styles */
    styles?: StyleDefinitions;
}
/**
 * Convert a Document to a ProseMirror document
 *
 * @param document - The Document to convert
 * @param options - Conversion options including style definitions
 */
declare function toProseDoc(document: Document, options?: ToProseDocOptions): Node;
/**
 * Convert HeaderFooter content (array of Paragraph/Table blocks) to a ProseMirror document.
 * Used for editing headers/footers in their own ProseMirror editor and for the
 * unified header/footer render pipeline. `theme` must be threaded for themeColor
 * resolution in cell shading (`<w:shd w:themeFill=...>`) — without it, themed
 * fills in HF tables fall back to the unresolved theme key.
 */
declare function headerFooterToProseDoc(content: Array<Paragraph | Table>, options?: ToProseDocOptions & {
    theme?: Theme | null;
}): Node;
/**
 * Convert footnote/endnote content (array of Paragraph/Table blocks) to a
 * ProseMirror document. Mirrors `headerFooterToProseDoc` so footnotes flow
 * through the same body pipeline (toFlowBlocks → measureBlocks →
 * renderFragment) and inherit its block support — paragraph + table + image
 * + textBox + fields. Pre-PR, footnoteLayout's `convertFootnoteToContent`
 * re-implemented run/paragraph conversion by hand and silently dropped
 * tables, images, and fields nested inside a footnote.
 */
declare function footnoteToProseDoc(content: Array<Paragraph | Table>, options?: ToProseDocOptions & {
    theme?: Theme | null;
}): Node;
/**
 * Create an empty ProseMirror document
 */
declare function createEmptyDoc(): Node;

/**
 * ProseMirror to Document Conversion
 *
 * Converts a ProseMirror document back to our Document type.
 * This enables round-trip editing: DOCX -> Document -> PM -> Document -> DOCX
 *
 * Key responsibilities:
 * - Coalesce consecutive text with same marks into single Runs
 * - Preserve paragraph attributes (paraId, textId, formatting)
 * - Handle marks -> TextFormatting conversion
 */

/**
 * Convert a ProseMirror document to our Document type
 */
declare function fromProseDoc(pmDoc: Node, baseDocument?: Document): Document;
/**
 * Update a Document with content from a ProseMirror document
 * Preserves all non-content parts of the original document
 */
declare function updateDocumentContent(originalDocument: Document, pmDoc: Node): Document;
/**
 * Convert a ProseMirror document back to an array of Paragraph/Table blocks.
 * Used for converting edited header/footer PM content back to the document model.
 */
declare function proseDocToBlocks(pmDoc: Node): (Paragraph | Table)[];

export { type ToProseDocOptions, createEmptyDoc, footnoteToProseDoc, fromProseDoc, headerFooterToProseDoc, proseDocToBlocks, toProseDoc, updateDocumentContent };
