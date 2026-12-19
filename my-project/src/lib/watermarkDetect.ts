import { supabase } from './supabaseClient'

export type WatermarkProviderId =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'unicode'

export type WatermarkProviderStatus =
  | 'detected'
  | 'not_detected'
  | 'unavailable'
  | 'insufficient_text'
  | 'error'

export type WatermarkProviderResult = {
  id: WatermarkProviderId
  status: WatermarkProviderStatus
  confidence?: number
  detail?: string
}

export type DetectWatermarksResult = {
  providers: WatermarkProviderResult[]
  scannedAt: string
  textHash: string
  wordCount: number
}

export function detectWatermarksApiUrl(): string {
  if (typeof window !== 'undefined') {
    const host = window.location.hostname
    if (host === 'localhost' || host === '127.0.0.1') {
      return '/api/detect-watermarks'
    }
  }
  const base = import.meta.env.VITE_SUPABASE_URL
  return `${base}/functions/v1/detect-watermarks`
}

export async function fetchProviderWatermarkScan(args: {
  text: string
  documentId?: string
  signal?: AbortSignal
}): Promise<DetectWatermarksResult | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session?.access_token) return null

  try {
    const res = await fetch(detectWatermarksApiUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY ?? '',
      },
      body: JSON.stringify({
        text: args.text,
        documentId: args.documentId,
      }),
      signal: args.signal,
    })

    const json = (await res.json()) as DetectWatermarksResult & {
      error?: string
    }
    if (!res.ok) {
      if (import.meta.env.DEV) {
        console.warn('[detect-watermarks]', json.error ?? res.status)
      }
      return null
    }
    return json
  } catch (e) {
    if (args.signal?.aborted) return null
    if (import.meta.env.DEV) {
      console.warn(
        '[detect-watermarks]',
        e instanceof Error ? e.message : e,
      )
    }
    return null
  }
}

export function providerDisplayName(id: WatermarkProviderId): string {
  switch (id) {
    case 'anthropic':
      return 'Claude (Anthropic)'
    case 'openai':
      return 'ChatGPT / OpenAI'
    case 'google':
      return 'Gemini (Google)'
    case 'unicode':
      return 'Unicode / format marks'
    default:
      return id
  }
}

export function providerStatusLabel(status: WatermarkProviderStatus): string {
  switch (status) {
    case 'detected':
      return 'Watermark detected'
    case 'not_detected':
      return 'No watermark found'
    case 'unavailable':
      return 'Detector unavailable'
    case 'insufficient_text':
      return 'Need more text'
    case 'error':
      return 'Check failed'
    default:
      return status
  }
}
