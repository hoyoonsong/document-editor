import type { EditOperationInsert } from './editTelemetryPlugin'
import { extractPasteSourceFromClipboard } from './pasteSource'
import { fetchPasteSourceFromExtension } from './pasteSourceExtension'
import { readLastExternalSourceUrl } from './pasteSourceStore'
import { pasteSourceLog } from './pasteSourceLog'

/** Last-chance URL before Supabase insert (extension + local bridge cache). */
export async function enrichExternalPasteSources(
  rows: EditOperationInsert[],
): Promise<EditOperationInsert[]> {
  const needs = rows.filter(
    (r) =>
      r.origin === 'external_paste' &&
      typeof r.meta?.sourcePageUrl !== 'string',
  )
  if (needs.length === 0) return rows

  pasteSourceLog('enrich:start', { count: needs.length })

  let url: string | null = readLastExternalSourceUrl()

  if (!url) {
    const ext = await fetchPasteSourceFromExtension()
    url = ext?.url ?? null
    if (url) pasteSourceLog('enrich:extension', { sourcePageUrl: url })
  }

  if (!url) {
    try {
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read()
        let html = ''
        let plain = ''
        let uriList = ''
        for (const item of items) {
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
        url = extractPasteSourceFromClipboard({ html, plain, uriList })
      }
    } catch (err) {
      pasteSourceLog('enrich:clipboard failed', {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  if (!url) {
    pasteSourceLog('enrich:no URL')
    return rows
  }

  pasteSourceLog('enrich:got URL', { sourcePageUrl: url })

  return rows.map((r) => {
    if (r.origin !== 'external_paste' || typeof r.meta?.sourcePageUrl === 'string') {
      return r
    }
    return {
      ...r,
      meta: { ...(r.meta ?? {}), sourcePageUrl: url },
    }
  })
}
