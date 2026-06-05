import {
  friendlySiteLabel,
  sourceFromFlaggedEvent,
  sourcePageUrlsFromPayload,
  type FlaggedEventSourceRow,
} from './pasteSource'

export type PlainSegment = {
  text: string
  flagged: boolean
  sourceUrl?: string
  sourceLabel?: string
}

type PasteRange = {
  start: number
  end: number
  sourceUrl?: string
  sourceLabel?: string
}

type FlagLike = FlaggedEventSourceRow & {
  kind: string
  created_at: string
}

type PasteSnippet = {
  text: string
  truncated: boolean
}

type NormalizedText = { text: string; map: number[] }
type NormalizedToken = { text: string; start: number; end: number }

function snippetsFromPayload(payload: unknown): PasteSnippet[] {
  if (!payload || typeof payload !== 'object') return []
  const p = payload as Record<string, unknown>
  const meta = p.meta
  if (!meta || typeof meta !== 'object') return []
  const m = meta as Record<string, unknown>
  const payloadTruncated = m.truncated === true
  const many = m.insertedTextPreviews
  if (Array.isArray(many)) {
    return many
      .filter((v): v is string => typeof v === 'string' && v.length > 0)
      .map((text) => ({
        text,
        truncated: payloadTruncated || /(?:…|\.{3})\s*$/u.test(text),
      }))
  }
  const s = m.insertedTextPreview
  return typeof s === 'string' && s.length > 0
    ? [{ text: s, truncated: payloadTruncated || /(?:…|\.{3})\s*$/u.test(s) }]
    : []
}

const PASTE_KINDS = new Set(['external_paste', 'clipboard_paste'])

function stripPreviewTruncation(s: string): string {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/(?:…|\.{3})\s*$/u, '')
    .trim()
}

function normalizeWithMap(s: string): NormalizedText {
  let text = ''
  const map: number[] = []
  let inWs = false

  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (/\s/.test(ch)) {
      if (!inWs) {
        text += ' '
        map.push(i)
        inWs = true
      }
      continue
    }
    text += ch
    map.push(i)
    inWs = false
  }

  if (text.startsWith(' ')) {
    text = text.slice(1)
    map.shift()
  }
  if (text.endsWith(' ')) {
    text = text.slice(0, -1)
    map.pop()
  }

  return { text, map }
}

function tokenizeNormalized(s: string): NormalizedToken[] {
  const tokens: NormalizedToken[] = []
  const re = /\S+/g
  let match: RegExpExecArray | null
  while ((match = re.exec(s)) != null) {
    tokens.push({
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
    })
  }
  return tokens
}

function toOriginalRange(
  normalizedPlain: NormalizedText,
  start: number,
  end: number,
): { start: number; end: number } | null {
  const originalStart = normalizedPlain.map[start]
  const originalEnd = normalizedPlain.map[end - 1]
  if (originalStart == null || originalEnd == null) return null
  return { start: originalStart, end: originalEnd + 1 }
}

function findContiguousSnippetRange(
  normalizedPlain: NormalizedText,
  snippetInfo: PasteSnippet,
  normalizedSearchFrom: number,
): { ranges: { start: number; end: number }[]; nextSearchFrom: number } | null {
  const snippet = stripPreviewTruncation(snippetInfo.text)
  if (!snippet) return null

  const normalizedSnippet = normalizeWithMap(snippet).text
  if (!normalizedSnippet) return null
  let idx = normalizedPlain.text.indexOf(normalizedSnippet, normalizedSearchFrom)
  if (idx === -1) idx = normalizedPlain.text.indexOf(normalizedSnippet)
  if (idx === -1) return null

  const range = toOriginalRange(
    normalizedPlain,
    idx,
    idx + normalizedSnippet.length,
  )
  if (!range) return null

  return {
    ranges: [range],
    nextSearchFrom: idx + normalizedSnippet.length,
  }
}

function findInterruptedSnippetRanges(
  normalizedPlain: NormalizedText,
  plainTokens: NormalizedToken[],
  snippetInfo: PasteSnippet,
  normalizedSearchFrom: number,
): { ranges: { start: number; end: number }[]; nextSearchFrom: number } | null {
  const snippet = stripPreviewTruncation(snippetInfo.text)
  if (!snippet) return null

  const snippetText = normalizeWithMap(snippet).text
  const snippetTokens = tokenizeNormalized(snippetText)
  if (snippetTokens.length === 0) return null

  let plainIndex = plainTokens.findIndex(
    (token) =>
      token.start >= normalizedSearchFrom && token.text === snippetTokens[0].text,
  )
  if (plainIndex === -1)
    plainIndex = plainTokens.findIndex((token) => token.text === snippetTokens[0].text)
  if (plainIndex === -1) return null

  const ranges: { start: number; end: number }[] = []
  let matched = 0
  let nextPlainIndex = plainIndex
  for (const snippetToken of snippetTokens) {
    let found = -1
    for (let i = nextPlainIndex; i < plainTokens.length; i++) {
      if (plainTokens[i].text === snippetToken.text) {
        found = i
        break
      }
    }
    if (found === -1) continue
    const plainToken = plainTokens[found]
    const range = toOriginalRange(normalizedPlain, plainToken.start, plainToken.end)
    if (range) ranges.push(range)
    matched += 1
    nextPlainIndex = found + 1
  }

  const matchedRatio = matched / snippetTokens.length
  if (matched < 3 || matchedRatio < 0.35 || ranges.length === 0) return null

  return {
    ranges,
    nextSearchFrom: plainTokens[nextPlainIndex - 1]?.end ?? normalizedSearchFrom,
  }
}

/**
 * Split `plain` into typed vs external-paste spans using stored `insertedTextPreview`
 * snippets (chronological, greedy from left). Best-effort: overlapping pastes may
 * miss if previews repeat heavily, but handles whitespace normalization and
 * truncated previews. Non-truncated paste records are aligned token-by-token as
 * a fallback so later edits inserted into a pasted chunk do not erase the whole
 * pasted highlight.
 */
export function buildPlaintextSegments(
  plain: string,
  events: FlagLike[],
): PlainSegment[] {
  if (!plain) return []

  const ranges: PasteRange[] = []
  const normalizedPlain = normalizeWithMap(plain)
  const plainTokens = tokenizeNormalized(normalizedPlain.text)
  const asc = [...events].sort(
    (a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  )

  let normalizedSearchFrom = 0
  for (const ev of asc) {
    if (!PASTE_KINDS.has(ev.kind)) continue
    const eventSources = sourcePageUrlsFromPayload(ev.payload)
    const fallbackSource = sourceFromFlaggedEvent(ev) ?? undefined
    const snippets = snippetsFromPayload(ev.payload)
    for (let si = 0; si < snippets.length; si++) {
      const snip = snippets[si]
      const sourceUrl =
        eventSources[si] ?? eventSources[0] ?? fallbackSource ?? undefined
      const sourceLabel = sourceUrl ? friendlySiteLabel(sourceUrl) : undefined
      const found =
        findContiguousSnippetRange(normalizedPlain, snip, normalizedSearchFrom) ??
        findInterruptedSnippetRanges(
          normalizedPlain,
          plainTokens,
          snip,
          normalizedSearchFrom,
        )
      if (!found) continue
      for (const r of found.ranges) {
        ranges.push({ ...r, sourceUrl, sourceLabel })
      }
      normalizedSearchFrom = found.nextSearchFrom
    }
  }

  ranges.sort((a, b) => a.start - b.start)
  const merged: PasteRange[] = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (!last || r.start > last.end + 1) {
      merged.push({ ...r })
      continue
    }
    last.end = Math.max(last.end, r.end)
    if (!last.sourceUrl && r.sourceUrl) {
      last.sourceUrl = r.sourceUrl
      last.sourceLabel = r.sourceLabel
    }
  }

  const out: PlainSegment[] = []
  let pos = 0
  for (const r of merged) {
    if (r.start > pos) out.push({ text: plain.slice(pos, r.start), flagged: false })
    out.push({
      text: plain.slice(r.start, r.end),
      flagged: true,
      sourceUrl: r.sourceUrl,
      sourceLabel: r.sourceLabel,
    })
    pos = r.end
  }
  if (pos < plain.length) out.push({ text: plain.slice(pos), flagged: false })
  return out.length > 0 ? out : [{ text: plain, flagged: false }]
}

/** Source URLs that still have highlighted paste text in the current document body. */
export function activePasteSourceUrls(
  plain: string,
  events: FlagLike[],
): Set<string> {
  const urls = new Set<string>()
  for (const seg of buildPlaintextSegments(plain, events)) {
    if (seg.flagged && seg.sourceUrl) urls.add(seg.sourceUrl)
  }
  return urls
}
