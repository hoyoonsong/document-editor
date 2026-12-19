/**
 * Local scan for format-based / Unicode text watermarks.
 * These are NOT Claude/OpenAI/Gemini statistical watermarks (which need provider keys).
 */

export type UnicodeWatermarkKind =
  | 'zero_width'
  | 'bidi_control'
  | 'bom'
  | 'suspicious_space'
  | 'homoglyph'

export type UnicodeWatermarkSpan = {
  start: number
  end: number
  kind: UnicodeWatermarkKind
  label: string
  /** Code points found in this span (for debugging / detail). */
  codes: string[]
}

export type UnicodeWatermarkScanResult = {
  spans: UnicodeWatermarkSpan[]
  counts: Record<UnicodeWatermarkKind, number>
}

/** Zero-width / format chars (excludes BOM — counted separately). */
const ZERO_WIDTH_RE = /[\u200B-\u200F\u2060-\u2064\u206A-\u206F\u180E]/gu
const BIDI_CONTROL_RE = /[\u202A-\u202E\u2066-\u2069]/gu
/** Narrow no-break space — historically seen in some model outputs as a fingerprint. */
const NNBSP = '\u202F'
/** Soft hyphen often used in steganographic watermark schemes. */
const SOFT_HYPHEN = '\u00AD'

/** Cyrillic letters that look like Latin when mixed into English words. */
const CYRILLIC_LOOKALIKES =
  /[\u0410\u0412\u0415\u041A\u041C\u041D\u041E\u0420\u0421\u0422\u0425\u0430\u0435\u043E\u0440\u0441\u0445\u0456]/gu

const KIND_LABEL: Record<UnicodeWatermarkKind, string> = {
  zero_width: 'Invisible / zero-width characters',
  bidi_control: 'Bidirectional control characters',
  bom: 'Byte-order mark',
  suspicious_space: 'Unusual space characters',
  homoglyph: 'Lookalike (homoglyph) characters',
}

function codePointLabel(ch: string): string {
  const cp = ch.codePointAt(0) ?? 0
  return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`
}

function emptyCounts(): Record<UnicodeWatermarkKind, number> {
  return {
    zero_width: 0,
    bidi_control: 0,
    bom: 0,
    suspicious_space: 0,
    homoglyph: 0,
  }
}

/** Expand a point/span so the highlight covers nearby visible characters. */
function expandVisibleContext(
  text: string,
  start: number,
  end: number,
  pad = 2,
): { start: number; end: number } {
  let s = start
  let e = end
  let left = 0
  while (s > 0 && left < pad) {
    s -= 1
    const ch = text[s]
    if (ch && !/\s/u.test(ch) && !isInvisibleChar(ch)) left += 1
  }
  let right = 0
  while (e < text.length && right < pad) {
    const ch = text[e]
    if (ch && !/\s/u.test(ch) && !isInvisibleChar(ch)) right += 1
    e += 1
  }
  // Prefer word bounds when possible
  while (s > 0 && /[^\s]/u.test(text[s - 1] ?? '')) s -= 1
  while (e < text.length && /[^\s]/u.test(text[e] ?? '')) e += 1
  return { start: s, end: Math.max(e, start + 1) }
}

function isInvisibleChar(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? -1
  if (cp === 0xfeff || cp === 0x00ad || cp === 0x180e) return true
  if (cp >= 0x200b && cp <= 0x200f) return true
  if (cp >= 0x202a && cp <= 0x202e) return true
  if (cp >= 0x2060 && cp <= 0x2064) return true
  if (cp >= 0x2066 && cp <= 0x2069) return true
  if (cp >= 0x206a && cp <= 0x206f) return true
  return false
}

function pushSpan(
  spans: UnicodeWatermarkSpan[],
  text: string,
  start: number,
  end: number,
  kind: UnicodeWatermarkKind,
  codes: string[],
) {
  const expanded = expandVisibleContext(text, start, end)
  // Merge with previous if overlapping same kind
  const last = spans[spans.length - 1]
  if (
    last &&
    last.kind === kind &&
    expanded.start <= last.end
  ) {
    last.end = Math.max(last.end, expanded.end)
    for (const c of codes) {
      if (!last.codes.includes(c)) last.codes.push(c)
    }
    return
  }
  spans.push({
    start: expanded.start,
    end: expanded.end,
    kind,
    label: KIND_LABEL[kind],
    codes,
  })
}

function scanRegexHits(
  text: string,
  re: RegExp,
  kind: UnicodeWatermarkKind,
  spans: UnicodeWatermarkSpan[],
  counts: Record<UnicodeWatermarkKind, number>,
) {
  re.lastIndex = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const raw = m[0] ?? ''
    if (!raw) continue
    const start = m.index
    const end = start + raw.length
    const codes = [...raw].map(codePointLabel)
    counts[kind] += raw.length
    pushSpan(spans, text, start, end, kind, codes)
  }
}

/**
 * Detect format-based watermarks in plain text.
 * Conservative: ordinary NBSP from Word is ignored; NNBSP/soft-hyphen need
 * multiple hits; homoglyphs require mixed scripts in one token.
 */
export function scanUnicodeWatermarks(text: string): UnicodeWatermarkScanResult {
  const spans: UnicodeWatermarkSpan[] = []
  const counts = emptyCounts()
  if (!text) return { spans, counts }

  // BOM anywhere
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\uFEFF') {
      counts.bom += 1
      pushSpan(spans, text, i, i + 1, 'bom', ['U+FEFF'])
    }
  }

  scanRegexHits(text, ZERO_WIDTH_RE, 'zero_width', spans, counts)
  scanRegexHits(text, BIDI_CONTROL_RE, 'bidi_control', spans, counts)

  // Soft hyphens — only flag if several (common stego payload)
  {
    const hits: number[] = []
    for (let i = 0; i < text.length; i++) {
      if (text[i] === SOFT_HYPHEN) hits.push(i)
    }
    if (hits.length >= 3) {
      counts.suspicious_space += hits.length
      for (const i of hits) {
        pushSpan(spans, text, i, i + 1, 'suspicious_space', ['U+00AD'])
      }
    }
  }

  // NNBSP — flag when count ≥ 3 OR > 8% of whitespace
  {
    const hits: number[] = []
    let ws = 0
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]
      if (!ch) continue
      if (/\s/u.test(ch)) ws += 1
      if (ch === NNBSP) hits.push(i)
    }
    // Require several hits — a single NNBSP can appear in normal typography.
    const dense = ws >= 10 && hits.length >= 2 && hits.length / ws > 0.08
    if (hits.length >= 3 || dense) {
      counts.suspicious_space += hits.length
      for (const i of hits) {
        pushSpan(spans, text, i, i + 1, 'suspicious_space', ['U+202F'])
      }
    }
  }

  // Homoglyphs: token mixes Latin letters with Cyrillic lookalikes
  {
    const tokenRe = /\S+/gu
    for (let m = tokenRe.exec(text); m; m = tokenRe.exec(text)) {
      const token = m[0] ?? ''
      const start = m.index
      if (token.length < 3) continue
      const hasLatin = /[A-Za-z]/.test(token)
      const cyrHits = token.match(CYRILLIC_LOOKALIKES)
      if (!hasLatin || !cyrHits || cyrHits.length < 2) continue
      counts.homoglyph += cyrHits.length
      pushSpan(
        spans,
        text,
        start,
        start + token.length,
        'homoglyph',
        cyrHits.map(codePointLabel),
      )
    }
  }

  spans.sort((a, b) => a.start - b.start || a.end - b.end)
  return { spans, counts }
}

export function unicodeWatermarkFindingCount(
  result: UnicodeWatermarkScanResult,
): number {
  return result.spans.length
}

export function hashTextForWatermarkCache(text: string): string {
  // FNV-1a 32-bit — good enough for cache keys, not crypto
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}
