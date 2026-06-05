export function suggestTitleApiUrl(): string {
  if (typeof window !== 'undefined') {
    const host = window.location.hostname
    if (host === 'localhost' || host === '127.0.0.1') {
      return '/api/suggest-title'
    }
  }
  const base = import.meta.env.VITE_SUPABASE_URL
  return `${base}/functions/v1/suggest-title`
}

export async function fetchSuggestedDocumentTitle(args: {
  documentId: string
  excerpt: string
  headers: Record<string, string>
  signal?: AbortSignal
}): Promise<string | null> {
  const res = await fetch(suggestTitleApiUrl(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...args.headers,
    },
    body: JSON.stringify({
      documentId: args.documentId,
      excerpt: args.excerpt,
    }),
    signal: args.signal,
  })

  const json = (await res.json()) as { title?: string | null; error?: string }
  if (!res.ok) {
    if (import.meta.env.DEV) {
      console.warn('[suggest-title]', json.error ?? res.status)
    }
    return null
  }
  const title = json.title?.trim()
  return title && title.length >= 3 ? title : null
}
