/** Fetch a public URL and return readable text for the agent. */

const MAX_BYTES = 1_500_000
const MAX_TEXT = 12_000
const TIMEOUT_MS = 12_000

function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '')
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '[::1]'
  ) {
    return true
  }
  if (h === 'metadata.google.internal' || h === 'metadata') return true

  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    const a = Number(ipv4[1])
    const b = Number(ipv4[2])
    if (a === 10 || a === 127 || a === 0) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
  }
  return false
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n)
      return Number.isFinite(code) ? String.fromCharCode(code) : _
    })
}

function stripTags(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|li|tr|section|article)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim(),
  )
}

function metaContent(html: string, attr: string, value: string): string {
  const re = new RegExp(
    `<meta[^>]+${attr}=["']${value}["'][^>]+content=["']([^"']+)["'][^>]*>|<meta[^>]+content=["']([^"']+)["'][^>]+${attr}=["']${value}["'][^>]*>`,
    'i',
  )
  const m = html.match(re)
  return decodeEntities((m?.[1] || m?.[2] || '').trim())
}

function extractJsonLd(html: string): string {
  const blocks: string[] = []
  const re =
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    const raw = m[1]?.trim()
    if (!raw) continue
    try {
      const parsed = JSON.parse(raw)
      blocks.push(JSON.stringify(parsed, null, 0).slice(0, 4000))
    } catch {
      blocks.push(raw.slice(0, 2000))
    }
    if (blocks.length >= 3) break
  }
  return blocks.join('\n')
}

function findLlmsTxtHref(html: string, base: URL): string | null {
  const re =
    /<link[^>]+rel=["'][^"']*alternate[^"']*["'][^>]+type=["']text\/plain["'][^>]+href=["']([^"']+)["'][^>]*>|<link[^>]+href=["']([^"']*llms\.txt[^"']*)["'][^>]*>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    const href = (m[1] || m[2] || '').trim()
    if (!href) continue
    try {
      return new URL(href, base).toString()
    } catch {
      /* ignore */
    }
  }
  return null
}

async function readResponseText(res: Response): Promise<string> {
  const buf = await res.arrayBuffer()
  const slice = buf.byteLength > MAX_BYTES ? buf.slice(0, MAX_BYTES) : buf
  return new TextDecoder('utf-8', { fatal: false }).decode(slice)
}

async function fetchOnce(
  url: string,
  init?: RequestInit,
): Promise<{ finalUrl: string; status: number; contentType: string; body: string }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, {
      ...init,
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
        'User-Agent':
          'PadderAgent/1.0 (+https://neopply.com; writing assistant URL reader)',
        ...(init?.headers ?? {}),
      },
    })
    const contentType = res.headers.get('content-type') || ''
    const body = await readResponseText(res)
    return {
      finalUrl: res.url || url,
      status: res.status,
      contentType,
      body,
    }
  } finally {
    clearTimeout(timer)
  }
}

function htmlToReadable(url: string, html: string): {
  title: string
  text: string
  sparse: boolean
  llmsHref: string | null
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const title = decodeEntities((titleMatch?.[1] || '').replace(/\s+/g, ' ').trim())
  const description =
    metaContent(html, 'name', 'description') ||
    metaContent(html, 'property', 'og:description')
  const jsonLd = extractJsonLd(html)
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)
  const bodyText = stripTags(bodyMatch?.[1] || html)
  const parts = [
    title ? `Title: ${title}` : '',
    description ? `Description: ${description}` : '',
    jsonLd ? `Structured data:\n${jsonLd}` : '',
    bodyText ? `Page text:\n${bodyText}` : '',
  ].filter(Boolean)
  const text = parts.join('\n\n').trim()
  const sparse = bodyText.length < 120 || /id=["']root["']/i.test(html)
  return {
    title,
    text,
    sparse,
    llmsHref: findLlmsTxtHref(html, new URL(url)),
  }
}

/**
 * Fetch a user-provided URL for agent context. Blocks private hosts.
 * For thin SPA shells, also pulls same-origin llms.txt when available.
 */
export async function fetchUrlAsText(rawUrl: string): Promise<string> {
  let parsed: URL
  try {
    parsed = new URL(String(rawUrl || '').trim())
  } catch {
    return 'Error: invalid URL.'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'Error: only http and https URLs are allowed.'
  }
  if (isBlockedHost(parsed.hostname)) {
    return 'Error: that host is not allowed.'
  }

  let primary: Awaited<ReturnType<typeof fetchOnce>>
  try {
    primary = await fetchOnce(parsed.toString())
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'fetch failed'
    return `Error: could not fetch URL (${msg}).`
  }

  if (primary.status >= 400) {
    return `Error: URL returned HTTP ${primary.status}.`
  }

  const ct = primary.contentType.toLowerCase()
  const isHtml = ct.includes('text/html') || /<html[\s>]/i.test(primary.body)
  const isText =
    ct.includes('text/plain') ||
    ct.includes('text/markdown') ||
    ct.includes('application/json') ||
    /\.txt($|\?)/i.test(primary.finalUrl)

  const chunks: string[] = [`Fetched: ${primary.finalUrl}`]

  if (isHtml) {
    const readable = htmlToReadable(primary.finalUrl, primary.body)
    if (readable.text) chunks.push(readable.text.slice(0, MAX_TEXT))

    const llmsCandidates = [
      readable.llmsHref,
      readable.sparse
        ? new URL('/llms.txt', primary.finalUrl).toString()
        : null,
    ].filter((u, i, arr): u is string => Boolean(u) && arr.indexOf(u) === i)

    for (const llmsUrl of llmsCandidates) {
      try {
        const llmsHost = new URL(llmsUrl).hostname
        if (isBlockedHost(llmsHost)) continue
        // Same-site only — do not follow off-origin llms.txt redirects as a vector.
        if (llmsHost !== new URL(primary.finalUrl).hostname) continue
        const llms = await fetchOnce(llmsUrl)
        if (llms.status >= 400) continue
        const plain = llms.body.trim()
        if (plain.length < 40) continue
        chunks.push(
          `Additional site summary (llms.txt):\n${plain.slice(0, MAX_TEXT)}`,
        )
        break
      } catch {
        /* ignore secondary fetch failures */
      }
    }
  } else if (isText || !ct) {
    chunks.push(primary.body.trim().slice(0, MAX_TEXT))
  } else {
    return `Error: unsupported content type (${ct || 'unknown'}).`
  }

  const out = chunks.join('\n\n').trim()
  if (!out || out === `Fetched: ${primary.finalUrl}`) {
    return 'Error: page had no readable text (it may be a client-rendered app).'
  }
  return out.slice(0, MAX_TEXT + 500)
}
