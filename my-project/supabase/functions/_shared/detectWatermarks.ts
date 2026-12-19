/**
 * Provider statistical watermark detection (Claude / OpenAI).
 * Unicode / format marks are scanned client-side — never inferred as Claude/OpenAI hits.
 */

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

export type DetectWatermarksEnv = {
  anthropicKey?: string | null
  anthropicUrl?: string | null
  openaiKey?: string | null
  openaiUrl?: string | null
}

const MIN_WORDS = 150
const MAX_CHARS = 120_000

const DEFAULT_ANTHROPIC_URL =
  'https://api.anthropic.com/v1/messages/detect_watermark'
const DEFAULT_OPENAI_URL = 'https://api.openai.com/v1/text_watermark/detect'

export function countWords(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/u).filter(Boolean).length
}

export function hashTextForWatermarkCache(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

function clampConfidence(n: unknown): number | undefined {
  if (typeof n !== 'number' || !Number.isFinite(n)) return undefined
  if (n < 0) return 0
  if (n > 1) return n > 100 ? Math.min(1, n / 100) : 1
  return n
}

/**
 * Normalize heterogeneous private-preview API JSON into detected / not_detected.
 */
export function interpretProviderPayload(
  json: unknown,
): Pick<WatermarkProviderResult, 'status' | 'confidence' | 'detail'> {
  if (!json || typeof json !== 'object') {
    return { status: 'error', detail: 'Empty detector response' }
  }
  const o = json as Record<string, unknown>

  const confidence = clampConfidence(
    o.confidence ??
      o.probability ??
      o.score ??
      o.watermark_probability ??
      o.detection_score,
  )

  const detectedRaw =
    o.detected ??
    o.is_watermarked ??
    o.watermarked ??
    o.has_watermark ??
    o.contains_watermark

  if (typeof detectedRaw === 'boolean') {
    return {
      status: detectedRaw ? 'detected' : 'not_detected',
      confidence,
      detail:
        typeof o.detail === 'string'
          ? o.detail
          : typeof o.message === 'string'
            ? o.message
            : undefined,
    }
  }

  if (confidence != null) {
    // Private APIs often return only a probability; use a conservative threshold.
    return {
      status: confidence >= 0.5 ? 'detected' : 'not_detected',
      confidence,
      detail:
        typeof o.detail === 'string'
          ? o.detail
          : `Likelihood ${(confidence * 100).toFixed(0)}%`,
    }
  }

  if (typeof o.status === 'string') {
    const s = o.status.toLowerCase()
    if (s === 'detected' || s === 'watermarked' || s === 'positive') {
      return { status: 'detected', detail: o.status }
    }
    if (
      s === 'not_detected' ||
      s === 'negative' ||
      s === 'clean' ||
      s === 'absent'
    ) {
      return { status: 'not_detected', detail: o.status }
    }
  }

  return {
    status: 'error',
    detail: 'Unrecognized detector response shape',
  }
}

async function callAnthropicDetector(
  text: string,
  key: string,
  url: string,
): Promise<WatermarkProviderResult> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        'x-api-key': key,
      },
      body: JSON.stringify({ text }),
    })
    const rawText = await res.text()
    let json: unknown = null
    try {
      json = rawText ? JSON.parse(rawText) : null
    } catch {
      json = null
    }
    if (!res.ok) {
      const errDetail =
        json && typeof json === 'object' && 'error' in json
          ? String((json as { error: unknown }).error)
          : rawText.slice(0, 200)
      return {
        id: 'anthropic',
        status: 'error',
        detail: `Claude detector HTTP ${res.status}: ${errDetail || 'error'}`,
      }
    }
    const interpreted = interpretProviderPayload(json)
    return { id: 'anthropic', ...interpreted }
  } catch (e) {
    return {
      id: 'anthropic',
      status: 'error',
      detail: e instanceof Error ? e.message : 'Claude detector request failed',
    }
  }
}

async function callOpenAiDetector(
  text: string,
  key: string,
  url: string,
): Promise<WatermarkProviderResult> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text, input: text }),
    })
    const rawText = await res.text()
    let json: unknown = null
    try {
      json = rawText ? JSON.parse(rawText) : null
    } catch {
      json = null
    }
    if (!res.ok) {
      const errDetail =
        json && typeof json === 'object' && 'error' in json
          ? JSON.stringify((json as { error: unknown }).error).slice(0, 200)
          : rawText.slice(0, 200)
      return {
        id: 'openai',
        status: 'error',
        detail: `OpenAI detector HTTP ${res.status}: ${errDetail || 'error'}`,
      }
    }
    const interpreted = interpretProviderPayload(json)
    return { id: 'openai', ...interpreted }
  } catch (e) {
    return {
      id: 'openai',
      status: 'error',
      detail: e instanceof Error ? e.message : 'OpenAI detector request failed',
    }
  }
}

export async function detectProviderWatermarks(
  textInput: string,
  env: DetectWatermarksEnv,
): Promise<DetectWatermarksResult> {
  const text = textInput.slice(0, MAX_CHARS)
  const wordCount = countWords(text)
  const textHash = hashTextForWatermarkCache(text)
  const scannedAt = new Date().toISOString()

  if (wordCount < MIN_WORDS) {
    return {
      scannedAt,
      textHash,
      wordCount,
      providers: [
        {
          id: 'anthropic',
          status: 'insufficient_text',
          detail: `Need ~${MIN_WORDS}+ words for reliable detection (have ${wordCount}).`,
        },
        {
          id: 'openai',
          status: 'insufficient_text',
          detail: `Need ~${MIN_WORDS}+ words for reliable detection (have ${wordCount}).`,
        },
        {
          id: 'google',
          status: 'unavailable',
          detail: 'No public Gemini text watermark detector yet.',
        },
      ],
    }
  }

  const anthropicKey = env.anthropicKey?.trim() || null
  const openaiKey = env.openaiKey?.trim() || null

  const anthropicPromise: Promise<WatermarkProviderResult> = anthropicKey
    ? callAnthropicDetector(
        text,
        anthropicKey,
        env.anthropicUrl?.trim() || DEFAULT_ANTHROPIC_URL,
      )
    : Promise.resolve({
        id: 'anthropic' as const,
        status: 'unavailable' as const,
        detail: 'Claude detector access pending — set ANTHROPIC_WATERMARK_DETECT_KEY when approved.',
      })

  const openaiPromise: Promise<WatermarkProviderResult> = openaiKey
    ? callOpenAiDetector(
        text,
        openaiKey,
        env.openaiUrl?.trim() || DEFAULT_OPENAI_URL,
      )
    : Promise.resolve({
        id: 'openai' as const,
        status: 'unavailable' as const,
        detail: 'OpenAI textGrain detector access pending — set OPENAI_WATERMARK_DETECT_KEY when approved.',
      })

  const [anthropic, openai] = await Promise.all([
    anthropicPromise,
    openaiPromise,
  ])

  return {
    scannedAt,
    textHash,
    wordCount,
    providers: [
      anthropic,
      openai,
      {
        id: 'google',
        status: 'unavailable',
        detail: 'No public Gemini text watermark detector yet.',
      },
    ],
  }
}
