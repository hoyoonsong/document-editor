import { useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { Json } from '../types/database'
import { plainTextFromDocBodyJson } from '../documentBodySync'
import { buildPlaintextSegments } from '../reportPlaintextSegments'
import {
  extractReportPageMetrics,
  extractReportParagraphs,
  flaggedRangesFromSegments,
  splitPieceByPasteRanges,
  type ReportParagraph,
  type ReportTextPiece,
} from '../reportBodyModel'

type FlagLike = {
  kind: string
  created_at: string
  payload: unknown
}

function renderStyledSpan(
  text: string,
  flagged: boolean,
  piece: Omit<ReportTextPiece, 'text'>,
  key: string,
) {
  const decorations = [
    piece.underline ? 'underline' : null,
    piece.strike ? 'line-through' : null,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <span
      key={key}
      className={
        flagged
          ? 'report-doc-run report-doc-run--paste'
          : 'report-doc-run report-doc-run--typed'
      }
      style={{
        fontWeight: piece.bold ? 700 : undefined,
        fontStyle: piece.italic ? 'italic' : undefined,
        textDecoration: decorations || undefined,
        fontSize: piece.fontSizePt
          ? `${piece.fontSizePt}pt`
          : piece.vertAlign
            ? '0.75em'
            : undefined,
        fontFamily: piece.fontFamily,
        verticalAlign:
          piece.vertAlign === 'superscript'
            ? 'super'
            : piece.vertAlign === 'subscript'
              ? 'sub'
              : undefined,
        color: flagged ? undefined : piece.color,
        backgroundColor: flagged ? undefined : piece.highlight,
      }}
    >
      {text}
    </span>
  )
}

function renderParagraph(
  para: ReportParagraph,
  spanCursor: { value: number },
  pasteRanges: { start: number; end: number }[],
  keyPrefix: string,
): ReactNode {
  const level = para.listLevel ?? 0
  const marker = para.listMarker?.trim() ? para.listMarker : null
  const leftIndent = para.indentLeftPx ?? (marker ? 36 + Math.min(level, 8) * 24 : 0)
  const hanging = para.hangingIndentPx ?? (marker ? 24 : 0)
  const paragraphStyle: CSSProperties = {
    marginTop: para.spaceBeforePx ? `${para.spaceBeforePx}px` : undefined,
    marginBottom:
      para.spaceAfterPx !== undefined ? `${para.spaceAfterPx}px` : undefined,
    paddingLeft: leftIndent ? `${leftIndent}px` : undefined,
    paddingRight: para.indentRightPx ? `${para.indentRightPx}px` : undefined,
    textIndent: para.firstLineIndentPx
      ? `${para.firstLineIndentPx}px`
      : marker && hanging
        ? `-${hanging}px`
        : undefined,
    textAlign: para.alignment,
    lineHeight: para.lineHeight,
  }

  const nodes: React.ReactNode[] = []
  let i = 0
  for (const piece of para.pieces) {
    if (!piece.text) continue
    const g0 = spanCursor.value
    const parts = splitPieceByPasteRanges(g0, piece.text, pasteRanges)
    spanCursor.value += piece.text.length
    for (const part of parts) {
      nodes.push(
        renderStyledSpan(
          part.text,
          part.flagged,
          piece,
          `${keyPrefix}-p${i++}`,
        ),
      )
    }
  }

  return (
    <div
      key={keyPrefix}
      className={`report-doc-paragraph${
        para.pageBreakBefore ? ' report-doc-paragraph--page-break' : ''
      }`}
      data-report-para-id={para.paraId}
      style={paragraphStyle}
    >
      {marker ? (
        <span
          className="report-doc-marker"
          style={{ minWidth: hanging ? `${hanging}px` : undefined }}
          aria-hidden
        >
          {marker}
        </span>
      ) : null}
      <span className="report-doc-para-inner">{nodes}</span>
    </div>
  )
}

type Props = {
  docBodyJson: Json | null
  recentFlagged: FlagLike[]
}

/**
 * Renders synced body JSON like a small document page, with paste vs typed highlights.
 */
export function ReportDocumentBody({ docBodyJson, recentFlagged }: Props) {
  const { paragraphs, pasteRanges, pageMetrics, emptyReason } = useMemo(() => {
    let paragraphs = extractReportParagraphs(docBodyJson)
    const pageMetrics = extractReportPageMetrics(docBodyJson)
    const flat = plainTextFromDocBodyJson(docBodyJson)
    if (paragraphs.length === 0 && flat.trim()) {
      paragraphs = flat.split('\n').map((line) => ({
        pieces: [{ text: line }],
      }))
    }
    if (!flat.trim() && paragraphs.length === 0) {
      return {
        paragraphs: [] as ReportParagraph[],
        pasteRanges: [] as { start: number; end: number }[],
        pageMetrics,
        emptyReason:
          'No body JSON yet — open the document so structure syncs from the editor.',
      }
    }
    const segments = buildPlaintextSegments(flat, recentFlagged)
    const pasteRanges = flaggedRangesFromSegments(segments)
    return {
      paragraphs,
      pasteRanges,
      pageMetrics,
      emptyReason: null as string | null,
    }
  }, [docBodyJson, recentFlagged])

  const spanCursor = { value: 0 }

  if (emptyReason) {
    return <p className="lander-empty">{emptyReason}</p>
  }

  const pageStyle: CSSProperties = {
    width: `${pageMetrics.widthPx}px`,
    minHeight: `${pageMetrics.minHeightPx}px`,
    paddingTop: `${pageMetrics.marginTopPx}px`,
    paddingRight: `${pageMetrics.marginRightPx}px`,
    paddingBottom: `${pageMetrics.marginBottomPx}px`,
    paddingLeft: `${pageMetrics.marginLeftPx}px`,
  }

  return (
    <div
      className="report-doc-page"
      style={pageStyle}
      role="article"
      aria-label="Synced document preview"
    >
      {paragraphs.map((para, idx) => {
        const key = `rp-${idx}`
        if (para.pieces.length === 0) {
          spanCursor.value += 1
          return (
            <div
              key={key}
              className="report-doc-paragraph report-doc-paragraph--empty"
            >
              <span className="report-doc-run report-doc-run--typed"> </span>
            </div>
          )
        }
        const el = renderParagraph(para, spanCursor, pasteRanges, key)
        if (idx < paragraphs.length - 1) spanCursor.value += 1
        return el
      })}
    </div>
  )
}
