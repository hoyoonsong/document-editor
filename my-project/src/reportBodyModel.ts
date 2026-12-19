import type { Json } from './types/database'
import { expandSyncedBodyJson } from './documentBodySync'

export type ReportTextPiece = {
  text: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  fontSizePt?: number
  fontFamily?: string
  color?: string
  highlight?: string
  vertAlign?: 'superscript' | 'subscript'
}

export type ReportParagraph = {
  paraId?: string
  pieces: ReportTextPiece[]
  listMarker?: string
  listLevel?: number
  isBullet?: boolean
  alignment?: 'left' | 'center' | 'right' | 'justify'
  indentLeftPx?: number
  indentRightPx?: number
  firstLineIndentPx?: number
  hangingIndentPx?: number
  spaceBeforePx?: number
  spaceAfterPx?: number
  lineHeight?: number | string
  pageBreakBefore?: boolean
}

export type ReportPageMetrics = {
  widthPx: number
  minHeightPx: number
  marginTopPx: number
  marginRightPx: number
  marginBottomPx: number
  marginLeftPx: number
}

const TWIPS_TO_PX = 96 / 1440

function twipsToPx(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v * TWIPS_TO_PX : undefined
}

function readCssColor(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined
  const s = v.trim()
  if (/^[0-9a-f]{6}$/i.test(s)) return `#${s}`
  if (/^#[0-9a-f]{3,8}$/i.test(s)) return s
  return s
}

function readHighlight(v: unknown): string | undefined {
  if (typeof v !== 'string' || v === 'none') return undefined
  const map: Record<string, string> = {
    yellow: '#fff59d',
    green: '#c8e6c9',
    cyan: '#b2ebf2',
    magenta: '#f8bbd0',
    blue: '#bbdefb',
    red: '#ffcdd2',
    darkYellow: '#fdd663',
    lightGray: '#e8eaed',
  }
  return map[v] ?? v
}

function collectRunText(items: unknown[]): string {
  let s = ''
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const it = item as { type?: string; text?: string; char?: string }
    if (it.type === 'text' && typeof it.text === 'string') s += it.text
    else if (it.type === 'tab') s += '\t'
    else if (it.type === 'break') s += '\n'
    else if (it.type === 'symbol' && typeof it.char === 'string') s += it.char
  }
  return s
}

function readFormatting(
  formatting: Record<string, unknown> | undefined,
): Omit<ReportTextPiece, 'text'> {
  if (!formatting) return {}
  const underline = formatting.underline
  const fontFamily = formatting.fontFamily as Record<string, unknown> | undefined
  const fontSize =
    typeof formatting.fontSize === 'number' ? formatting.fontSize / 2 : undefined
  return {
    bold: Boolean(formatting.bold),
    italic: Boolean(formatting.italic),
    underline:
      underline === true ||
      (typeof underline === 'object' &&
        underline !== null &&
        (underline as { style?: unknown }).style !== 'none'),
    strike: Boolean(formatting.strike || formatting.doubleStrike),
    fontSizePt: fontSize,
    fontFamily:
      typeof fontFamily?.ascii === 'string'
        ? fontFamily.ascii
        : typeof fontFamily?.hAnsi === 'string'
          ? fontFamily.hAnsi
          : undefined,
    color: readCssColor(formatting.color),
    highlight: readHighlight(formatting.highlight),
    vertAlign:
      formatting.vertAlign === 'superscript' || formatting.vertAlign === 'subscript'
        ? formatting.vertAlign
        : undefined,
  }
}

function toAlpha(n: number, upper: boolean): string {
  let s = ''
  let x = Math.max(1, n)
  while (x > 0) {
    x -= 1
    s = String.fromCharCode((upper ? 65 : 97) + (x % 26)) + s
    x = Math.floor(x / 26)
  }
  return s
}

function toRoman(n: number, upper: boolean): string {
  const table: [number, string][] = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ]
  let x = Math.max(1, n)
  let out = ''
  for (const [value, glyph] of table) {
    while (x >= value) {
      out += glyph
      x -= value
    }
  }
  return upper ? out : out.toLowerCase()
}

function formatCounter(n: number, fmt: unknown): string {
  switch (fmt) {
    case 'upperLetter':
      return toAlpha(n, true)
    case 'lowerLetter':
      return toAlpha(n, false)
    case 'upperRoman':
      return toRoman(n, true)
    case 'lowerRoman':
      return toRoman(n, false)
    case 'decimalZero':
      return String(n).padStart(2, '0')
    default:
      return String(n)
  }
}

function defaultBullet(level: number): string {
  return ['•', '○', '▪'][level % 3]
}

function readParagraphStyle(formatting: Record<string, unknown> | undefined) {
  if (!formatting) return {}
  const alignment =
    formatting.alignment === 'both'
      ? 'justify'
      : formatting.alignment === 'center' ||
          formatting.alignment === 'right' ||
          formatting.alignment === 'left'
        ? formatting.alignment
        : undefined
  const lineSpacing =
    typeof formatting.lineSpacing === 'number'
      ? formatting.lineSpacingRule === 'auto' || !formatting.lineSpacingRule
        ? formatting.lineSpacing / 240
        : `${formatting.lineSpacing * TWIPS_TO_PX}px`
      : undefined
  const firstLine = twipsToPx(formatting.indentFirstLine)
  const hanging = formatting.hangingIndent && firstLine ? Math.abs(firstLine) : undefined
  return {
    alignment,
    indentLeftPx: twipsToPx(formatting.indentLeft),
    indentRightPx: twipsToPx(formatting.indentRight),
    firstLineIndentPx: formatting.hangingIndent ? undefined : firstLine,
    hangingIndentPx: hanging,
    spaceBeforePx: twipsToPx(formatting.spaceBefore),
    spaceAfterPx: twipsToPx(formatting.spaceAfter),
    lineHeight: lineSpacing,
    pageBreakBefore: Boolean(formatting.pageBreakBefore),
  } satisfies Omit<ReportParagraph, 'pieces' | 'listMarker' | 'listLevel' | 'isBullet'>
}

function collectPiecesFromParagraphContent(nodes: unknown[]): ReportTextPiece[] {
  const pieces: ReportTextPiece[] = []
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue
    const n = node as {
      type?: string
      content?: unknown[]
      children?: unknown[]
      formatting?: Record<string, unknown>
    }
    if (n.type === 'run') {
      const fmt = readFormatting(n.formatting)
      const text = collectRunText(n.content ?? [])
      if (text) pieces.push({ text, ...fmt })
    } else if (n.type === 'hyperlink' && Array.isArray(n.children)) {
      pieces.push(...collectPiecesFromParagraphContent(n.children))
    } else if (
      n.type === 'bookmarkStart' ||
      n.type === 'bookmarkEnd' ||
      n.type === 'commentRangeStart' ||
      n.type === 'commentRangeEnd'
    ) {
      continue
    } else if (Array.isArray(n.content)) {
      pieces.push(...collectPiecesFromParagraphContent(n.content))
    }
  }
  return pieces
}

/**
 * Turn synced `doc_body_json` (DocumentBody-shaped) into paragraphs for the report UI.
 */
export function extractReportParagraphs(docBody: Json | null): ReportParagraph[] {
  if (docBody == null || typeof docBody !== 'object' || Array.isArray(docBody))
    return []

  const root = expandSyncedBodyJson(docBody as Record<string, unknown>)
  const content = root.content
  if (!Array.isArray(content)) return []

  const out: ReportParagraph[] = []
  const counters = new Map<number, number[]>()
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    const b = block as {
      type?: string
      content?: unknown[]
      paraId?: string
      formatting?: Record<string, unknown>
      listRendering?: {
        marker?: string
        level?: number
        markerHidden?: boolean
        isBullet?: boolean
        numId?: number
        numFmt?: string
        levelNumFmts?: unknown[]
        abstractNumId?: number
      }
      renderedPageBreakBefore?: boolean
    }
    if (b.type === 'paragraph') {
      const pieces = collectPiecesFromParagraphContent(b.content ?? [])
      const lr = b.listRendering
      const formatting = b.formatting
      const numPr = formatting?.numPr as Record<string, unknown> | undefined
      const numId =
        typeof lr?.numId === 'number'
          ? lr.numId
          : typeof numPr?.numId === 'number'
            ? numPr.numId
            : undefined
      const listLevel =
        typeof lr?.level === 'number'
          ? lr.level
          : typeof numPr?.ilvl === 'number'
            ? numPr.ilvl
            : undefined
      const hasList = numId != null && numId !== 0 && listLevel != null
      const isBullet = Boolean(
        lr?.isBullet || lr?.numFmt === 'bullet' || lr?.numFmt === 'none' || numId === 1,
      )
      let listMarker =
        lr && typeof lr.marker === 'string' && !lr.markerHidden ? lr.marker : undefined
      if (hasList && !listMarker) {
        if (isBullet) {
          listMarker = defaultBullet(listLevel)
        } else {
          const key = lr?.abstractNumId ?? numId
          const nums = counters.get(key) ?? new Array(9).fill(0)
          nums[listLevel] += 1
          for (let i = listLevel + 1; i < nums.length; i++) nums[i] = 0
          counters.set(key, nums)
          listMarker = `${formatCounter(nums[listLevel], lr?.numFmt)}.`
        }
      } else if (hasList && listMarker && !isBullet && listMarker.includes('%')) {
        const key = lr?.abstractNumId ?? numId
        const nums = counters.get(key) ?? new Array(9).fill(0)
        nums[listLevel] += 1
        for (let i = listLevel + 1; i < nums.length; i++) nums[i] = 0
        counters.set(key, nums)
        const fmts = lr?.levelNumFmts ?? []
        listMarker = listMarker.replace(/%(\d+)/g, (_m, raw: string) => {
          const idx = Number(raw) - 1
          return formatCounter(nums[idx] || 1, fmts[idx] ?? lr?.numFmt)
        })
      }
      out.push({
        paraId: typeof b.paraId === 'string' ? b.paraId : undefined,
        pieces,
        listMarker,
        listLevel,
        isBullet,
        ...readParagraphStyle(b.formatting),
        pageBreakBefore:
          Boolean(b.renderedPageBreakBefore) ||
          Boolean(readParagraphStyle(b.formatting).pageBreakBefore),
      })
    } else if (b.type === 'table') {
      out.push({ pieces: [{ text: '\n[TABLE]\n' }] })
    }
  }
  return out
}

export function extractReportPageMetrics(docBody: Json | null): ReportPageMetrics {
  const fallback: ReportPageMetrics = {
    widthPx: 12240 * TWIPS_TO_PX,
    minHeightPx: 15840 * TWIPS_TO_PX,
    marginTopPx: 1440 * TWIPS_TO_PX,
    marginRightPx: 1440 * TWIPS_TO_PX,
    marginBottomPx: 1440 * TWIPS_TO_PX,
    marginLeftPx: 1440 * TWIPS_TO_PX,
  }
  if (docBody == null || typeof docBody !== 'object' || Array.isArray(docBody))
    return fallback

  const sect = (docBody as Record<string, unknown>).finalSectionProperties
  if (!sect || typeof sect !== 'object') return fallback
  const s = sect as Record<string, unknown>
  return {
    widthPx: twipsToPx(s.pageWidth) ?? fallback.widthPx,
    minHeightPx: twipsToPx(s.pageHeight) ?? fallback.minHeightPx,
    marginTopPx: twipsToPx(s.marginTop) ?? fallback.marginTopPx,
    marginRightPx: twipsToPx(s.marginRight) ?? fallback.marginRightPx,
    marginBottomPx: twipsToPx(s.marginBottom) ?? fallback.marginBottomPx,
    marginLeftPx: twipsToPx(s.marginLeft) ?? fallback.marginLeftPx,
  }
}

export type ReportPasteRange = {
  start: number
  end: number
  sourceUrl?: string
  sourceLabel?: string
}

export type ReportWatermarkRange = {
  start: number
  end: number
  label: string
}

export type ReportTextOverlayPart = {
  text: string
  flagged: boolean
  watermark?: boolean
  sourceUrl?: string
  sourceLabel?: string
  watermarkLabel?: string
}

export function pasteRangesFromSegments(
  segments: {
    text: string
    flagged: boolean
    sourceUrl?: string
    sourceLabel?: string
  }[],
): ReportPasteRange[] {
  let pos = 0
  const out: ReportPasteRange[] = []
  for (const s of segments) {
    const start = pos
    const end = pos + s.text.length
    if (s.flagged) {
      out.push({
        start,
        end,
        sourceUrl: s.sourceUrl,
        sourceLabel: s.sourceLabel,
      })
    }
    pos = end
  }
  return out
}

/** @deprecated Use pasteRangesFromSegments */
export function flaggedRangesFromSegments(
  segments: { text: string; flagged: boolean }[],
): { start: number; end: number }[] {
  return pasteRangesFromSegments(segments)
}

/**
 * Split a text slice that sits at [globalStart, globalStart + text.length) by paste ranges.
 */
export function splitPieceByPasteRanges(
  globalStart: number,
  text: string,
  pasteRanges: ReportPasteRange[],
): ReportTextOverlayPart[] {
  if (!text) return []
  const g0 = globalStart
  const g1 = globalStart + text.length
  const hits = pasteRanges
    .map((r) => ({
      s: Math.max(r.start, g0),
      e: Math.min(r.end, g1),
      sourceUrl: r.sourceUrl,
      sourceLabel: r.sourceLabel,
    }))
    .filter((r) => r.s < r.e)
    .sort((a, b) => a.s - b.s)

  if (hits.length === 0) return [{ text, flagged: false }]

  const out: ReportTextOverlayPart[] = []
  let pos = g0
  for (const h of hits) {
    if (pos < h.s) {
      out.push({
        text: text.slice(pos - g0, h.s - g0),
        flagged: false,
      })
    }
    out.push({
      text: text.slice(h.s - g0, h.e - g0),
      flagged: true,
      sourceUrl: h.sourceUrl,
      sourceLabel: h.sourceLabel,
    })
    pos = h.e
  }
  if (pos < g1) {
    out.push({ text: text.slice(pos - g0), flagged: false })
  }
  return out
}

function splitUnflaggedByWatermarks(
  globalStart: number,
  text: string,
  watermarkRanges: ReportWatermarkRange[],
): ReportTextOverlayPart[] {
  if (!text) return []
  const g0 = globalStart
  const g1 = globalStart + text.length
  const hits = watermarkRanges
    .map((r) => ({
      s: Math.max(r.start, g0),
      e: Math.min(r.end, g1),
      label: r.label,
    }))
    .filter((r) => r.s < r.e)
    .sort((a, b) => a.s - b.s)

  if (hits.length === 0) return [{ text, flagged: false }]

  const out: ReportTextOverlayPart[] = []
  let pos = g0
  for (const h of hits) {
    if (pos < h.s) {
      out.push({
        text: text.slice(pos - g0, h.s - g0),
        flagged: false,
      })
    }
    out.push({
      text: text.slice(h.s - g0, h.e - g0),
      flagged: false,
      watermark: true,
      watermarkLabel: h.label,
    })
    pos = h.e
  }
  if (pos < g1) {
    out.push({ text: text.slice(pos - g0), flagged: false })
  }
  return out
}

/**
 * Paste highlights win over Unicode watermark highlights on overlap.
 */
export function splitPieceByOverlays(
  globalStart: number,
  text: string,
  pasteRanges: ReportPasteRange[],
  watermarkRanges: ReportWatermarkRange[],
): ReportTextOverlayPart[] {
  const pasteParts = splitPieceByPasteRanges(globalStart, text, pasteRanges)
  if (watermarkRanges.length === 0) return pasteParts

  const out: ReportTextOverlayPart[] = []
  let cursor = globalStart
  for (const part of pasteParts) {
    if (part.flagged || !part.text) {
      out.push(part)
      cursor += part.text.length
      continue
    }
    const wmParts = splitUnflaggedByWatermarks(
      cursor,
      part.text,
      watermarkRanges,
    )
    out.push(...wmParts)
    cursor += part.text.length
  }
  return out
}
