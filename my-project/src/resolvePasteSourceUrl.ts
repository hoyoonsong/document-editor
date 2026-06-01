import {
  consumeExtensionSessionPasteUrl,
  consumePendingPasteSourceUrl,
  getExtensionPasteSourceInFlight,
  peekExtensionSessionPaste,
  peekPendingPasteSourceUrl,
  waitForPasteSourceSettle,
} from './pasteCapture'
import { isSafeHttpUrl, normalizeUrl } from './pasteSource'
import {
  advanceMinCopiedAt,
  readLastExternalSourceUrl,
  rememberLastExternalSourceUrl,
} from './pasteSourceStore'
import { pasteSourceLog } from './pasteSourceLog'

function finalize(
  url: string,
  via: string,
  copiedAt?: number | null,
): string {
  const normalized = normalizeUrl(url)
  rememberLastExternalSourceUrl(normalized, copiedAt ?? undefined)
  if (typeof copiedAt === 'number' && Number.isFinite(copiedAt)) {
    advanceMinCopiedAt(copiedAt)
  } else {
    advanceMinCopiedAt(Date.now())
  }
  pasteSourceLog(`resolve:${via}`, {
    sourcePageUrl: normalized,
    copiedAt: copiedAt ?? null,
  })
  return normalized
}

function tryResolveFromLocalState(): string | null {
  const pending = peekPendingPasteSourceUrl()
  if (pending && isSafeHttpUrl(pending)) {
    consumePendingPasteSourceUrl()
    return finalize(pending, 'pending')
  }

  const session = peekExtensionSessionPaste()
  if (session?.url && isSafeHttpUrl(session.url)) {
    consumeExtensionSessionPasteUrl()
    return finalize(session.url, 'session', session.copiedAt)
  }

  const cached = readLastExternalSourceUrl()
  if (cached && isSafeHttpUrl(cached)) {
    return finalize(cached, 'last-url')
  }

  return null
}

/** Resolve external paste source URL (session → pending → extension buffer). */
export async function resolvePasteSourceForExternalPaste(): Promise<string | null> {
  const extPromise = getExtensionPasteSourceInFlight()

  const immediate = tryResolveFromLocalState()
  if (immediate) return immediate

  await waitForPasteSourceSettle(500)

  for (let attempt = 0; attempt < 20; attempt++) {
    const hit = tryResolveFromLocalState()
    if (hit) return hit
    if (attempt > 0) await waitForPasteSourceSettle(50)
  }

  const ext = await extPromise
  if (ext?.url && isSafeHttpUrl(ext.url)) {
    consumePendingPasteSourceUrl()
    consumeExtensionSessionPasteUrl()
    return finalize(ext.url, 'extension', ext.copiedAt ?? null)
  }

  const leftover = tryResolveFromLocalState()
  if (leftover) return leftover

  pasteSourceLog('resolve:none')
  return null
}
