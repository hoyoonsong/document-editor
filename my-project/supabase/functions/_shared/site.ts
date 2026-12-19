const ALLOWED_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  'padder.ai',
  'www.padder.ai',
  'admin.padder.ai',
  'www.admin.padder.ai',
])

function originFromHeader(value: string | null): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    const host = url.hostname.toLowerCase()
    if (!ALLOWED_HOSTS.has(host) && !host.endsWith('.localhost')) return null
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.origin
  } catch {
    return null
  }
}

/** Prefer the browser origin when it is a known Padder host, then PUBLIC_SITE_URL. */
export function publicSiteUrl(req: Request, fallback = 'http://localhost:5176'): string {
  const fromOrigin = originFromHeader(req.headers.get('Origin'))
  if (fromOrigin) return fromOrigin
  const fromReferer = originFromHeader(req.headers.get('Referer'))
  if (fromReferer) return fromReferer
  const configured =
    Deno.env.get('PUBLIC_SITE_URL') ?? Deno.env.get('SITE_URL') ?? fallback
  return configured.replace(/\/$/, '')
}
