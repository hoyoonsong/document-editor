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

export type OutlineBlock = {
  pos: number
  nodeSize: number
  paraId: string | null
  styleId?: string | null
}

/**
 * Character range for a question: the heading plus every paragraph under it
 * until the next heading. Positions match ProseMirror (inside the blocks).
 */
export function sectionTextRange(
  blocks: OutlineBlock[],
  paraId: string,
): { from: number; to: number } | null {
  const index = blocks.findIndex((block) => block.paraId === paraId)
  if (index < 0) return null
  let end = blocks[index]
  for (let i = index + 1; i < blocks.length; i++) {
    if (isHeadingStyle(blocks[i].styleId ?? undefined)) break
    end = blocks[i]
  }
  const from = blocks[index].pos + 1
  const to = Math.max(from, end.pos + end.nodeSize - 1)
  return { from, to }
}

export type QuestionSection = {
  paraId: string
  /** ProseMirror position of the heading node (inclusive). */
  fromPos: number
  /** Position just after the last paragraph in the section (exclusive). */
  toPos: number
}

/** Heading plus the paragraphs under it, until the next heading. */
export function questionSections(blocks: OutlineBlock[]): QuestionSection[] {
  const out: QuestionSection[] = []
  for (let i = 0; i < blocks.length; i++) {
    const heading = blocks[i]
    if (!heading.paraId || !isHeadingStyle(heading.styleId ?? undefined)) continue
    let end = heading
    for (let j = i + 1; j < blocks.length; j++) {
      if (isHeadingStyle(blocks[j].styleId ?? undefined)) break
      end = blocks[j]
    }
    out.push({
      paraId: heading.paraId,
      fromPos: heading.pos,
      toPos: end.pos + end.nodeSize,
    })
  }
  return out
}

/** Outline heading that owns this paragraph, including the heading itself. */
export function headingParaIdForBlock(
  blocks: OutlineBlock[],
  paraId: string,
): string | null {
  const index = blocks.findIndex((block) => block.paraId === paraId)
  if (index < 0) return null
  for (let i = index; i >= 0; i--) {
    const id = blocks[i].paraId
    if (id && isHeadingStyle(blocks[i].styleId ?? undefined)) return id
  }
  return null
}

export type SectionBand = {
  paraId: string
  top: number
  bottom: number
  left: number
  right: number
}

/**
 * Which question the pointer is in, including a margin around the text.
 * Overlaps go to the band the pointer is actually inside.
 */
/** Stretch each band through the gap around it, splitting the space with its neighbors. */
export function expandSectionBands(bands: SectionBand[], pad = 12): SectionBand[] {
  const sorted = [...bands].sort((a, b) => a.top - b.top)
  return sorted.map((band, index) => {
    const prev = sorted[index - 1]
    const next = sorted[index + 1]
    return {
      ...band,
      top: prev ? (prev.bottom + band.top) / 2 : band.top - pad,
      bottom: next ? (band.bottom + next.top) / 2 : band.bottom + pad,
    }
  })
}

export function sectionBandAtPoint(
  bands: SectionBand[],
  x: number,
  y: number,
  pad = 12,
): SectionBand | null {
  let best: SectionBand | null = null
  let bestDist = Infinity
  for (const band of bands) {
    const insideX = x >= band.left - pad && x <= band.right + pad
    const insideY = y >= band.top - pad && y <= band.bottom + pad
    if (!insideX || !insideY) continue
    const dy = y < band.top ? band.top - y : y > band.bottom ? y - band.bottom : 0
    if (dy < bestDist) {
      best = band
      bestDist = dy
    }
  }
  return best
}
