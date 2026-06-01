import { getPasteCaptureSnapshot } from './pasteCapture'
import { extractPasteSourceFromClipboard } from './pasteSource'
import {
  fetchPasteSourceFromExtension,
  probePasteSourceExtensionBridge,
} from './pasteSourceExtension'
import { pasteSourceLog } from './pasteSourceLog'

export { isPasteSourceDebug, pasteSourceLog } from './pasteSourceLog'

function clipPreview(s: string, max = 280): string {
  const t = s.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  return `${t.slice(0, max)}…`
}

/** Read clipboard now and log what extraction would return (no paste needed). */
export async function probeClipboardForSourceUrl(): Promise<{
  sourcePageUrl: string | null
  htmlLen: number
  plainLen: number
  uriList: string
  types: string[]
}> {
  let html = ''
  let plain = ''
  let uriList = ''
  const types: string[] = []

  try {
    if (navigator.clipboard?.read) {
      const items = await navigator.clipboard.read()
      for (const item of items) {
        types.push(...item.types)
        if (item.types.includes('text/html')) {
          html = await (await item.getType('text/html')).text()
        }
        if (item.types.includes('text/plain')) {
          plain = await (await item.getType('text/plain')).text()
        }
        if (item.types.includes('text/uri-list')) {
          uriList = await (await item.getType('text/uri-list')).text()
        }
      }
    } else {
      pasteSourceLog('probe: navigator.clipboard.read not available')
    }
  } catch (err) {
    pasteSourceLog('probe: clipboard.read failed', {
      error: err instanceof Error ? err.message : String(err),
    })
  }

  const sourcePageUrl = extractPasteSourceFromClipboard({
    html,
    plain,
    uriList,
  })

  pasteSourceLog('probe: result', {
    sourcePageUrl,
    htmlLen: html.length,
    plainLen: plain.length,
    uriList: clipPreview(uriList, 120),
    types,
    htmlPreview: clipPreview(html),
    plainPreview: clipPreview(plain, 120),
    pendingFromLastPaste: getPasteCaptureSnapshot(),
  })

  return { sourcePageUrl, htmlLen: html.length, plainLen: plain.length, uriList, types }
}

export function installPasteSourceDebugGlobals(): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return
  const w = window as Window & {
    debugPasteSource?: typeof probeClipboardForSourceUrl
    debugPasteSourceExtension?: () => Promise<{
      bridgeInstalled: boolean
      latestCopy: Awaited<ReturnType<typeof fetchPasteSourceFromExtension>>
    }>
    __pasteSourceDebugHelp?: () => void
  }
  w.debugPasteSource = probeClipboardForSourceUrl
  w.debugPasteSourceExtension = async () => {
    const marked = document.documentElement.getAttribute(
      'data-doc-editor-paste-source-ext',
    )
    const bridgeInstalled = await probePasteSourceExtensionBridge()
    const latestCopy = await fetchPasteSourceFromExtension()
    pasteSourceLog('probe:extension', {
      domMarker: marked,
      bridgeInstalled,
      latestCopy,
    })
    return { domMarker: marked, bridgeInstalled, latestCopy }
  }
  w.__pasteSourceDebugHelp = () => {
    console.log(`
[paste-source] Debug helpers (dev only)
  debugPasteSource()           — read system clipboard now and log extracted URL
  debugPasteSourceExtension()  — ping browser extension + show latest recorded copy
  localStorage.setItem('paste-source-debug','0')  — silence [paste-source] logs
  localStorage.removeItem('paste-source-debug')     — re-enable logs (default in dev)

Install extension: Chrome → Extensions → Load unpacked → my-project/browser-extension

Watch the console when you paste externally — you should see:
  1. capture:window (capture-phase listener)
  2. capture:extension (if browser extension recorded a copy)
  3. telemetry:flush (when text is inserted)
  4. enrich:async (before Supabase insert, if URL was missing)
  5. supabase:insert (final URL going to DB)
`)
  }
  pasteSourceLog('installed — run debugPasteSource() or __pasteSourceDebugHelp()')
}
