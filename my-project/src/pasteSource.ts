export type ClipboardPasteInput = {
  html: string
  plain: string
  uriList?: string
}

/** Best-effort source page from clipboard types available on paste. */
export function extractPasteSourceFromClipboard(
  input: ClipboardPasteInput,
): string | null {
  const fromUri = extractPasteSourceFromUriList(input.uriList ?? '')
  if (fromUri) return fromUri

  const fromHtml = extractPasteSourceFromClipboardHtml(input.html)
  if (fromHtml) return fromHtml

  return extractUrlFromPlainText(input.plain)
}

function extractPasteSourceFromUriList(uriList: string): string | null {
  for (const line of uriList.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (isSafeHttpUrl(trimmed)) return normalizeUrl(trimmed)
  }
  return null
}

function extractUrlFromPlainText(text: string): string | null {
  const m = text.match(/\bhttps?:\/\/[^\s<>"']+/i)
  if (!m) return null
  const raw = m[0].replace(URL_TRAILING_PUNCT_RE, '')
  return isSafeHttpUrl(raw) ? normalizeUrl(raw) : null
}

const URL_TRAILING_PUNCT_RE = /[)\].,;:!?]+$/

function baseHrefFromHtml(html: string): string | null {
  const m = html.match(/<base[^>]+href=["']([^"']+)["']/i)
  if (!m?.[1]) return null
  try {
    const u = new URL(m[1])
    return isSafeHttpUrl(u.href) ? u.href : null
  } catch {
    return null
  }
}

function resolveHref(href: string, base: string | null): string | null {
  const normalized = normalizeUrl(href)
  if (!normalized) return null
  if (isSafeHttpUrl(normalized)) return normalized
  if (!base || !normalized.startsWith('/')) return null
  try {
    const u = new URL(normalized, base)
    return isSafeHttpUrl(u.href) ? u.href : null
  } catch {
    return null
  }
}

/** Extract a page URL embedded in clipboard HTML (best-effort). */
export function extractPasteSourceFromClipboardHtml(html: string): string | null {
  if (!html.trim()) return null

  const sourceUrl = html.match(
    /SourceURL:\s*(https?:\/\/[^\s<>"']+?)(?:--\s*>|\s|$)/i,
  )
  if (sourceUrl?.[1] && isSafeHttpUrl(sourceUrl[1])) {
    return normalizeUrl(sourceUrl[1])
  }

  const savedFrom = html.match(
    /saved\s+from\s+url=\([0-9A-Fa-f]+\)(https?:\/\/[^\s<>"']+)/i,
  )
  if (savedFrom?.[1] && isSafeHttpUrl(savedFrom[1])) {
    return normalizeUrl(savedFrom[1])
  }

  const ogUrl = html.match(
    /<meta[^>]+property=["']og:url["'][^>]+content=["'](https?:\/\/[^"']+)["']/i,
  )
  if (ogUrl?.[1] && isSafeHttpUrl(ogUrl[1])) {
    return normalizeUrl(ogUrl[1])
  }

  const base = baseHrefFromHtml(html)
  const hrefRe = /href\s*=\s*["']([^"']+)["']/gi
  const candidates: string[] = []
  let match: RegExpExecArray | null
  while ((match = hrefRe.exec(html)) !== null) {
    const resolved = resolveHref(match[1], base)
    if (!resolved || !isSafeHttpUrl(resolved)) continue
    if (isLikelyAssetUrl(resolved)) continue
    candidates.push(resolved)
  }

  if (candidates.length > 0) return pickBestPageUrl(candidates)

  const loose = extractLooseUrlsFromHtml(html)
  return loose.length > 0 ? pickBestPageUrl(loose) : null
}

function extractLooseUrlsFromHtml(html: string): string[] {
  const out: string[] = []
  const re = /https?:\/\/[^\s"'<>]+/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    const raw = m[0].replace(URL_TRAILING_PUNCT_RE, '')
    if (!isSafeHttpUrl(raw)) continue
    if (isLikelyAssetUrl(raw)) continue
    out.push(normalizeUrl(raw))
  }
  return out
}

export function sourcePageUrlsFromPayload(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return []
  const meta = (payload as Record<string, unknown>).meta
  if (!meta || typeof meta !== 'object') return []
  const m = meta as Record<string, unknown>
  const many = m.sourcePageUrls
  if (Array.isArray(many)) {
    return many.filter(
      (u): u is string => typeof u === 'string' && isSafeHttpUrl(u),
    )
  }
  const one = m.sourcePageUrl
  return typeof one === 'string' && isSafeHttpUrl(one) ? [normalizeUrl(one)] : []
}

function pickBestPageUrl(urls: string[]): string {
  const counts = new Map<string, number>()
  for (const url of urls) {
    try {
      const host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase()
      counts.set(host, (counts.get(host) ?? 0) + 1)
    } catch {
      /* ignore */
    }
  }
  let bestHost = ''
  let bestCount = 0
  for (const [host, count] of counts) {
    if (count > bestCount) {
      bestHost = host
      bestCount = count
    }
  }

  const onHost = urls.filter((u) => {
    try {
      return new URL(u).hostname.replace(/^www\./i, '').toLowerCase() === bestHost
    } catch {
      return false
    }
  })

  const pool = onHost.length > 0 ? onHost : urls
  pool.sort((a, b) => pathScore(a) - pathScore(b))
  return pool[0]
}

/** Prefer shorter paths (likely page URLs, not deep assets). */
function pathScore(url: string): number {
  try {
    return new URL(url).pathname.length
  } catch {
    return 9999
  }
}

export type FlaggedEventSourceRow = {
  payload: unknown
  source_page_url?: string | null
}

export function sourceFromFlaggedEvent(row: FlaggedEventSourceRow): string | null {
  if (row.source_page_url && isSafeHttpUrl(row.source_page_url)) {
    return normalizeUrl(row.source_page_url)
  }
  return sourceFromFlaggedPayload(row.payload)
}

export function sourceFromFlaggedPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const root = payload as Record<string, unknown>
  const top = root.source_page_url ?? root.sourcePageUrl
  if (typeof top === 'string' && isSafeHttpUrl(top)) {
    return normalizeUrl(top)
  }
  const meta = root.meta
  if (!meta || typeof meta !== 'object') return null
  const raw = (meta as Record<string, unknown>).sourcePageUrl
  return typeof raw === 'string' && isSafeHttpUrl(raw) ? normalizeUrl(raw) : null
}

const SITE_LABELS: Record<string, string> = {
  'chatgpt.com': 'ChatGPT',
  'chat.openai.com': 'ChatGPT',
  'openai.com': 'OpenAI',
  'claude.ai': 'Claude',
  'anthropic.com': 'Anthropic',
  'gemini.google.com': 'Gemini',
  'google.com': 'Google',
  'docs.google.com': 'Google Docs',
  'wikipedia.org': 'Wikipedia',
  'nytimes.com': 'New York Times',
  'wsj.com': 'Wall Street Journal',
  'bbc.com': 'BBC',
  'bbc.co.uk': 'BBC',
  'reddit.com': 'Reddit',
  'twitter.com': 'X',
  'x.com': 'X',
  'facebook.com': 'Facebook',
  'instagram.com': 'Instagram',
  'linkedin.com': 'LinkedIn',
  'youtube.com': 'YouTube',
  'stanford.edu': 'Stanford',
  'stanfordspeakersbureau.com': 'Stanford Speakers Bureau',
  'www.stanfordspeakersbureau.com': 'Stanford Speakers Bureau',
  'harvard.edu': 'Harvard',
  'mit.edu': 'MIT',
  'medium.com': 'Medium',
  'substack.com': 'Substack',
  'notion.so': 'Notion',
  'github.com': 'GitHub',
  'stackoverflow.com': 'Stack Overflow',
}

export function friendlySiteLabel(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase()
    if (SITE_LABELS[host]) return SITE_LABELS[host]

    const parts = host.split('.')
    if (parts.length >= 2) {
      const base = parts.slice(-2).join('.')
      if (SITE_LABELS[base]) return SITE_LABELS[base]
      const stem = parts[parts.length - 2]
      if (stem && stem.length > 2) {
        return stem.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
      }
    }
    return host
  } catch {
    return 'External site'
  }
}

export function normalizeUrl(raw: string): string {
  return raw.trim().replace(/&amp;/gi, '&')
}

export function isSafeHttpUrl(s: string): boolean {
  try {
    const u = new URL(s)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

function isLikelyAssetUrl(url: string): boolean {
  try {
    const path = new URL(url).pathname.toLowerCase()
    return /\.(png|jpe?g|gif|webp|svg|ico|css|js|woff2?)$/i.test(path)
  } catch {
    return false
  }
}
