import { extractPasteSourceFromClipboard } from './pasteSource'
import {
  fetchPasteSourceFromExtension,
  type ExtensionPasteSource,
} from './pasteSourceExtension'
import { rememberLastExternalSourceUrl } from './pasteSourceStore'
import { pasteSourceLog } from './pasteSourceLog'

const PENDING_TTL_MS = 8_000
/** Written by browser-extension/content-bridge.js when a copy is recorded. */
export const EXT_SESSION_KEY = 'doc-editor-pending-paste-url'
const EXT_SESSION_MAX_AGE_MS = 600_000

let extensionFetchPromise: Promise<ExtensionPasteSource | null> | null = null

export type ExtensionSessionPaste = {
  url: string
  copiedAt: number | null
}

/** Single in-flight extension query per paste (window + telemetry share this). */
export function getExtensionPasteSourceInFlight(): Promise<ExtensionPasteSource | null> {
  if (!extensionFetchPromise) {
    extensionFetchPromise = fetchPasteSourceFromExtension().finally(() => {
      extensionFetchPromise = null
    })
  }
  return extensionFetchPromise
}

function parseSessionEntry(raw: string | null): ExtensionSessionPaste | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as {
      url?: string
      at?: number
      copiedAt?: number
    }
    if (typeof parsed.url !== 'string' || !parsed.url) return null
    const at =
      typeof parsed.copiedAt === 'number'
        ? parsed.copiedAt
        : typeof parsed.at === 'number'
          ? parsed.at
          : null
    if (at != null && Date.now() - at > EXT_SESSION_MAX_AGE_MS) return null
    return { url: parsed.url, copiedAt: at }
  } catch {
    return null
  }
}

export function peekExtensionSessionPaste(): ExtensionSessionPaste | null {
  try {
    return parseSessionEntry(sessionStorage.getItem(EXT_SESSION_KEY))
  } catch {
    return null
  }
}

export function peekExtensionSessionPasteUrl(): string | null {
  return peekExtensionSessionPaste()?.url ?? null
}

export function consumeExtensionSessionPasteUrl(): string | null {
  const entry = peekExtensionSessionPaste()
  try {
    sessionStorage.removeItem(EXT_SESSION_KEY)
  } catch {
    /* ignore */
  }
  return entry?.url ?? null
}

type PendingPaste = {
  sourcePageUrl: string | null
  until: number
}

let pending: PendingPaste = { sourcePageUrl: null, until: 0 }
let extensionLookupGen = 0

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Capture-phase paste listener — runs before the editor consumes the event. */
export function recordClipboardPaste(event: ClipboardEvent): void {
  const dt = event.clipboardData
  if (!dt) return

  const html = dt.getData('text/html') ?? ''
  const plain = dt.getData('text/plain') ?? ''
  const uriList = dt.getData('text/uri-list') ?? ''

  const types = [...dt.types]
  const fromClipboard = extractPasteSourceFromClipboard({ html, plain, uriList })
  const fromExtensionSession = peekExtensionSessionPasteUrl()
  const initialUrl = fromClipboard ?? fromExtensionSession
  if (initialUrl) rememberLastExternalSourceUrl(initialUrl)

  pending = {
    sourcePageUrl: initialUrl,
    until: Date.now() + PENDING_TTL_MS,
  }
  pasteSourceLog('capture:window', {
    sourcePageUrl: initialUrl,
    fromExtensionSession: fromExtensionSession ?? null,
    types,
    htmlLen: html.length,
    plainLen: plain.length,
    uriListLen: uriList.length,
  })

  const gen = ++extensionLookupGen
  void getExtensionPasteSourceInFlight().then((ext) => {
    if (gen !== extensionLookupGen) return
    if (Date.now() > pending.until) return
    if (ext?.url) {
      rememberLastExternalSourceUrl(ext.url, ext.copiedAt ?? undefined)
      supplementPendingPasteSourceUrl(ext.url)
      pasteSourceLog('capture:extension', { sourcePageUrl: ext.url })
    }
  })
}

export function peekPendingPasteSourceUrl(): string | null {
  if (Date.now() > pending.until) return null
  return pending.sourcePageUrl
}

export function consumePendingPasteSourceUrl(): string | null {
  if (Date.now() > pending.until) return null
  const url = pending.sourcePageUrl
  pending.sourcePageUrl = null
  pending.until = 0
  pasteSourceLog('capture:consume', { sourcePageUrl: url })
  return url
}

export function supplementPendingPasteSourceUrl(url: string | null): void {
  if (!url || Date.now() > pending.until) return
  if (!pending.sourcePageUrl) {
    pending.sourcePageUrl = url
    pending.until = Math.max(pending.until, Date.now() + PENDING_TTL_MS)
  }
}

export function getPasteCaptureSnapshot(): {
  sourcePageUrl: string | null
  expired: boolean
  msLeft: number
} {
  const msLeft = Math.max(0, pending.until - Date.now())
  return {
    sourcePageUrl: pending.sourcePageUrl,
    expired: Date.now() > pending.until,
    msLeft,
  }
}

/** Brief pause while extension bridge / background catch up with the copy buffer. */
export async function waitForPasteSourceSettle(maxWaitMs = 400): Promise<void> {
  const deadline = Date.now() + maxWaitMs
  while (Date.now() < deadline) {
    if (peekExtensionSessionPasteUrl() || peekPendingPasteSourceUrl()) return
    if (extensionFetchPromise) {
      await Promise.race([extensionFetchPromise, sleep(40)])
      if (peekExtensionSessionPasteUrl() || peekPendingPasteSourceUrl()) return
    } else {
      await sleep(40)
    }
  }
}
