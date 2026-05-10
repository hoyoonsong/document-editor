import type { Document } from '@eigenpal/docx-js-editor'
import {
  getParagraphs,
  getParagraphText,
  isHeadingStyle,
  parseHeadingLevel,
} from '@eigenpal/docx-js-editor/headless'

export type OutlineItem = {
  paraId: string
  level: number
  text: string
}

/**
 * Build a navigation outline from heading paragraphs in the OOXML document model.
 */
export function buildOutline(doc: Document | null): OutlineItem[] {
  if (!doc?.package?.document) return []
  const paragraphs = getParagraphs(doc.package.document)
  const out: OutlineItem[] = []
  for (const p of paragraphs) {
    const sid = p.formatting?.styleId
    if (!isHeadingStyle(sid)) continue
    const level =
      parseHeadingLevel(sid) ??
      (p.formatting?.outlineLevel !== undefined ? p.formatting.outlineLevel + 1 : 1)
    const text = getParagraphText(p).trim()
    if (!text) continue
    const paraId = p.paraId
    if (!paraId) continue
    out.push({ paraId, level: Math.min(Math.max(level, 1), 9), text })
  }
  return out
}
