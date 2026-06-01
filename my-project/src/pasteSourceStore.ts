import { isSafeHttpUrl, normalizeUrl } from './pasteSource'

const LAST_URL_KEY = 'doc-editor-last-external-source-url'

/** Match extension copy buffer max age (content-bridge / background). */
export const EXT_SOURCE_URL_MAX_AGE_MS = 600_000

const MIN_COPY_AT_KEY = 'doc-editor-min-copy-at'

/** After a paste is attributed, ignore extension copies at or before this time. */
export function getMinCopiedAt(): number {
  try {
    const v = sessionStorage.getItem(MIN_COPY_AT_KEY)
    const n = v ? Number(v) : 0
    return Number.isFinite(n) ? n : 0
  } catch {
    return 0
  }
}

export function advanceMinCopiedAt(copiedAt: number): void {
  if (!Number.isFinite(copiedAt)) return
  try {
    const prev = getMinCopiedAt()
    if (copiedAt > prev) {
      sessionStorage.setItem(MIN_COPY_AT_KEY, String(Math.floor(copiedAt)))
    }
  } catch {
    /* ignore */
  }
}

export function rememberLastExternalSourceUrl(
  url: string,
  copiedAt?: number,
): void {
  if (!isSafeHttpUrl(url)) return
  try {
    const at = Date.now()
    localStorage.setItem(
      LAST_URL_KEY,
      JSON.stringify({
        url: normalizeUrl(url),
        at,
        ...(typeof copiedAt === 'number' ? { copiedAt } : {}),
      }),
    )
  } catch {
    /* ignore */
  }
}

/**
 * Last external copy URL written by the extension bridge (or capture).
 * Respects minCopiedAt so a previous paste is not re-attributed.
 */
export function readLastExternalSourceUrl(
  maxAgeMs = EXT_SOURCE_URL_MAX_AGE_MS,
): string | null {
  try {
    const raw = localStorage.getItem(LAST_URL_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as {
      url?: string
      at?: number
      copiedAt?: number
    }
    if (typeof parsed.url !== 'string' || !isSafeHttpUrl(parsed.url)) return null
    const stamp =
      typeof parsed.copiedAt === 'number'
        ? parsed.copiedAt
        : typeof parsed.at === 'number'
          ? parsed.at
          : null
    if (stamp == null) return null
    if (Date.now() - stamp > maxAgeMs) return null
    if (stamp <= getMinCopiedAt()) return null
    return normalizeUrl(parsed.url)
  } catch {
    return null
  }
}

/** @deprecated Use readLastExternalSourceUrl — kept for short-window callers. */
export function readRecentExternalSourceUrl(
  maxAgeMs = 4_000,
): string | null {
  return readLastExternalSourceUrl(maxAgeMs)
}
