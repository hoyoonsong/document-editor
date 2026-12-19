/** Product / admin host helpers for padder.ai subdomains. */

export function isDocsHost(hostname: string) {
  const host = hostname.toLowerCase()
  return host === 'docs.padder.ai' || host === 'www.docs.padder.ai'
}

export function isEdHost(hostname: string) {
  const host = hostname.toLowerCase()
  return host === 'ed.padder.ai' || host === 'www.ed.padder.ai'
}

export function isAdminHost(hostname: string) {
  const host = hostname.toLowerCase()
  return (
    host === 'admin.padder.ai' ||
    host === 'www.admin.padder.ai' ||
    host === 'admin.localhost'
  )
}

/** Main marketing / app origin (not admin / docs / ed). */
export function mainSiteOrigin(): string {
  const configured = (import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined)?.replace(
    /\/$/,
    '',
  )
  if (configured) return configured
  if (typeof window === 'undefined') return 'https://padder.ai'
  const host = window.location.hostname.toLowerCase()
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost')) {
    return window.location.origin
  }
  return 'https://padder.ai'
}

/**
 * URL for the org / platform admin console.
 * Stay on the current host so /admin keeps working on localhost and www.padder.ai
 * until admin.padder.ai is attached.
 */
export function adminConsoleHref(path = '/admin'): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (typeof window === 'undefined') return normalized

  const host = window.location.hostname.toLowerCase()
  if (isAdminHost(host)) {
    return normalized === '/admin' ? '/' : normalized
  }
  return normalized
}
