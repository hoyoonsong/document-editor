import { isSafeHttpUrl, normalizeUrl } from './pasteSource'
import { getMinCopiedAt } from './pasteSourceStore'
import { pasteSourceLog } from './pasteSourceLog'

export const PASTE_SOURCE_EXT_REQUEST = 'doc-editor-paste-source:request'
export const PASTE_SOURCE_EXT_RESPONSE = 'doc-editor-paste-source:response'
export const PASTE_SOURCE_EXT_DOM_REQUEST = 'doc-editor-paste-source:dom-request'

const DEFAULT_MAX_AGE_MS = 600_000
const BRIDGE_TIMEOUT_MS = 1200

export type ExtensionPasteSource = {
  url: string
  title?: string | null
  hostname?: string | null
  copiedAt?: number | null
}

export function isPasteSourceExtensionMarked(): boolean {
  if (typeof document === 'undefined') return false
  return (
    document.documentElement?.getAttribute('data-doc-editor-paste-source-ext') ===
    '1'
  )
}

type BridgeResponse = {
  url: string | null
  bridge?: boolean
  error?: string | null
  title?: string | null
  hostname?: string | null
  copiedAt?: number | null
  entryCount?: number
}

function parseBridgeResponse(data: Record<string, unknown> | null): BridgeResponse | null {
  if (!data || data.type !== PASTE_SOURCE_EXT_RESPONSE) return null
  return {
    url: typeof data.url === 'string' ? data.url : null,
    bridge: data.bridge === true,
    error: typeof data.error === 'string' ? data.error : null,
    title: typeof data.title === 'string' ? data.title : null,
    hostname: typeof data.hostname === 'string' ? data.hostname : null,
    copiedAt: typeof data.copiedAt === 'number' ? data.copiedAt : null,
    entryCount: typeof data.entryCount === 'number' ? data.entryCount : undefined,
  }
}

function extensionResultFromBridge(
  resp: BridgeResponse,
): ExtensionPasteSource | null {
  const rawUrl = resp.url
  if (!rawUrl || !isSafeHttpUrl(rawUrl)) {
    pasteSourceLog('extension:no-url', {
      bridge: resp.bridge ?? false,
      error: resp.error ?? null,
      entryCount: resp.entryCount ?? null,
      marked: isPasteSourceExtensionMarked(),
    })
    return null
  }

  const url = normalizeUrl(rawUrl)
  if (!url) return null

  pasteSourceLog('extension:hit', {
    url,
    hostname: resp.hostname ?? null,
    copiedAt: resp.copiedAt ?? null,
  })
  return {
    url,
    title: resp.title ?? null,
    hostname: resp.hostname ?? null,
    copiedAt: resp.copiedAt ?? null,
  }
}

/**
 * Ask the Document Editor browser extension for the most recent external copy URL.
 * Returns null when the extension is not installed or no recent copy exists.
 */
export function fetchPasteSourceFromExtension(
  maxAgeMs = DEFAULT_MAX_AGE_MS,
): Promise<ExtensionPasteSource | null> {
  if (typeof window === 'undefined') return Promise.resolve(null)

  return new Promise((resolve) => {
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`

    let settled = false
    const finish = (value: ExtensionPasteSource | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timeout)
      window.removeEventListener('message', onMessage)
      document.removeEventListener(PASTE_SOURCE_EXT_RESPONSE, onDomResponse)
      resolve(value)
    }

    const timeout = window.setTimeout(() => {
      pasteSourceLog('extension:timeout', {
        maxAgeMs,
        marked: isPasteSourceExtensionMarked(),
      })
      finish(null)
    }, BRIDGE_TIMEOUT_MS)

    const handlePayload = (data: Record<string, unknown> | null) => {
      if (!data || data.id !== id) return
      const resp = parseBridgeResponse(data)
      if (!resp) return
      finish(extensionResultFromBridge(resp))
    }

    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return
      handlePayload(ev.data as Record<string, unknown> | null)
    }

    const onDomResponse = (ev: Event) => {
      const detail = (ev as CustomEvent<Record<string, unknown>>).detail
      handlePayload(detail ?? null)
    }

    window.addEventListener('message', onMessage)
    document.addEventListener(PASTE_SOURCE_EXT_RESPONSE, onDomResponse)

    const payload = {
      type: PASTE_SOURCE_EXT_REQUEST,
      id,
      maxAgeMs,
      minCopiedAt: getMinCopiedAt(),
    }
    window.postMessage(payload, window.location.origin)
    document.dispatchEvent(
      new CustomEvent(PASTE_SOURCE_EXT_DOM_REQUEST, { detail: payload }),
    )
  })
}

/** True when the extension content script answered a bridge ping (URL may still be null). */
export function probePasteSourceExtensionBridge(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false)

  return new Promise((resolve) => {
    const id = `ping-${Date.now()}`
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      window.clearTimeout(timeout)
      window.removeEventListener('message', onMessage)
      document.removeEventListener(PASTE_SOURCE_EXT_RESPONSE, onDomResponse)
      resolve(ok)
    }

    const timeout = window.setTimeout(() => finish(false), BRIDGE_TIMEOUT_MS)

    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return
      const data = ev.data as Record<string, unknown> | null
      if (!data || data.type !== PASTE_SOURCE_EXT_RESPONSE || data.id !== id) return
      finish(data.bridge === true)
    }

    const onDomResponse = (ev: Event) => {
      const data = (ev as CustomEvent<Record<string, unknown>>).detail
      if (!data || data.type !== PASTE_SOURCE_EXT_RESPONSE || data.id !== id) return
      finish(data.bridge === true)
    }

    window.addEventListener('message', onMessage)
    document.addEventListener(PASTE_SOURCE_EXT_RESPONSE, onDomResponse)

    const payload = { type: PASTE_SOURCE_EXT_REQUEST, id, maxAgeMs: 120_000 }
    window.postMessage(payload, window.location.origin)
    document.dispatchEvent(
      new CustomEvent(PASTE_SOURCE_EXT_DOM_REQUEST, { detail: payload }),
    )
  })
}
