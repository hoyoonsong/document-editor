import { useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { Json } from '../types/database'
import { plainTextFromDocBodyJson } from '../documentBodySync'
import { isAiAssistSourceUrl } from '../pasteSource'
import { buildPlaintextSegments } from '../reportPlaintextSegments'
import {
  extractReportPageMetrics,
  extractReportParagraphs,
  pasteRangesFromSegments,
  splitPieceByOverlays,
  type ReportParagraph,
  type ReportTextPiece,
  type ReportWatermarkRange,
} from '../reportBodyModel'

type FlagLike = {
  kind: string
  created_at: string
  payload: unknown
  source_page_url?: string | null
}

const URL_RE = /\bhttps?:\/\/[^\s<>"']+/gi
const URL_TRAILING_PUNCT_RE = /[)\].,;:!?]+$/

function splitUrlAndTrailingPunct(raw: string): { url: string; trailing: string } {
  const m = raw.match(URL_TRAILING_PUNCT_RE)
  if (!m) return { url: raw, trailing: '' }
  const trailing = m[0]
  return { url: raw.slice(0, -trailing.length), trailing }
}

function isSafeHttpUrl(s: string): boolean {
  try {
    const u = new URL(s)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

function linkifyText(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let i = 0
  URL_RE.lastIndex = 0
  for (let m = URL_RE.exec(text); m; m = URL_RE.exec(text)) {
    const raw = m[0] ?? ''
    const start = m.index
    const end = start + raw.length
    if (start > last) out.push(text.slice(last, start))

    const { url, trailing } = splitUrlAndTrailingPunct(raw)
    if (url && isSafeHttpUrl(url)) {
      out.push(
        <a
          key={`${keyPrefix}-u${i++}`}
          className="report-doc-link"
          href={url}
          target="_blank"
          rel="noreferrer noopener"
        >
          {url}
        </a>,
      )
    } else {
      out.push(raw)
    }
    if (trailing) out.push(trailing)
    last = end
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

type TextRunProps = {
  text: string
  flagged: boolean
  watermark?: boolean
  piece: Omit<ReportTextPiece, 'text'>
  key: string
  sourceUrl?: string
  sourceLabel?: string
  watermarkLabel?: string
}

function renderTextRun({
  text,
  flagged,
  watermark,
  piece,
  key,
  sourceUrl,
  sourceLabel,
  watermarkLabel,
}: TextRunProps) {
  const decorations = [
    piece.underline ? 'underline' : null,
    piece.strike ? 'line-through' : null,
  ]
    .filter(Boolean)
    .join(' ')

  const marked = flagged || watermark
  const runStyle: CSSProperties = {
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
    color: marked ? undefined : piece.color,
    backgroundColor: marked ? undefined : piece.highlight,
  }

  if (watermark && !flagged) {
    const label = watermarkLabel ?? 'Unicode / format watermark'
    return (
      <span
        key={key}
        className="report-doc-watermark-source"
        title={label}
      >
        <span
          className="report-doc-run report-doc-run--watermark"
          style={runStyle}
        >
          {linkifyText(text, key)}
        </span>
        <span className="report-doc-paste-tooltip" role="tooltip">
          {label}
        </span>
      </span>
    )
  }

  const aiSource = flagged && isAiAssistSourceUrl(sourceUrl)
  const pasteClass = aiSource
    ? 'report-doc-run report-doc-run--paste report-doc-run--paste-ai'
    : 'report-doc-run report-doc-run--paste report-doc-run--paste-external'
  const sourceClass = aiSource
    ? 'report-doc-paste-source report-doc-paste-source--ai'
    : 'report-doc-paste-source report-doc-paste-source--external'

  const inner = (
    <span
      className={flagged ? pasteClass : 'report-doc-run report-doc-run--typed'}
      style={runStyle}
    >
      {linkifyText(text, key)}
    </span>
  )

  if (!flagged) {
    return <span key={key}>{inner}</span>
  }

  const label = sourceLabel ?? (sourceUrl ? 'External site' : 'External paste')
  const tooltip = sourceUrl ? `From ${label}` : label

  if (sourceUrl) {
    return (
      <a
        key={key}
        className={sourceClass}
        href={sourceUrl}
        target="_blank"
        rel="noreferrer noopener"
        title={tooltip}
        aria-label={tooltip}
      >
        {inner}
        <span className="report-doc-paste-tooltip" role="tooltip">
          {label}
        </span>
      </a>
    )
  }

  return (
    <span
      key={key}
      className={`${sourceClass} report-doc-paste-source--no-link`}
      title={tooltip}
    >
      {inner}
      <span className="report-doc-paste-tooltip" role="tooltip">
        {label}
      </span>
    </span>
  )
}

function renderParagraph(
  para: ReportParagraph,
  spanCursor: { value: number },
  pasteRanges: ReturnType<typeof pasteRangesFromSegments>,
  watermarkRanges: ReportWatermarkRange[],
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
    const parts = splitPieceByOverlays(
      g0,
      piece.text,
      pasteRanges,
      watermarkRanges,
    )
    spanCursor.value += piece.text.length
    for (const part of parts) {
      nodes.push(
        renderTextRun({
          text: part.text,
          flagged: part.flagged,
          watermark: part.watermark,
          piece,
          key: `${keyPrefix}-p${i++}`,
          sourceUrl: part.sourceUrl,
          sourceLabel: part.sourceLabel,
          watermarkLabel: part.watermarkLabel,
        }),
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
  watermarkRanges?: ReportWatermarkRange[]
}

/**
 * Renders synced body JSON like a small document page, with paste vs typed highlights.
 */
export function ReportDocumentBody({
  docBodyJson,
  recentFlagged,
  watermarkRanges = [],
}: Props) {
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
      if (docBodyJson != null) {
        return {
          paragraphs: [] as ReportParagraph[],
          pasteRanges: [] as ReturnType<typeof pasteRangesFromSegments>,
          pageMetrics,
          emptyReason: null as string | null,
        }
      }
      return {
        paragraphs: [] as ReportParagraph[],
        pasteRanges: [] as ReturnType<typeof pasteRangesFromSegments>,
        pageMetrics,
        emptyReason:
          'No body JSON yet — open the document so structure syncs from the editor.',
      }
    }
    const segments = buildPlaintextSegments(flat, recentFlagged)
    const pasteRanges = pasteRangesFromSegments(segments)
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

  if (paragraphs.length === 0) {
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
        className="report-doc-page report-doc-page--blank"
        style={pageStyle}
        role="article"
        aria-label="Empty document tab"
      />
    )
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
        const el = renderParagraph(
          para,
          spanCursor,
          pasteRanges,
          watermarkRanges,
          key,
        )
        if (idx < paragraphs.length - 1) spanCursor.value += 1
        return el
      })}
    </div>
  )
}
