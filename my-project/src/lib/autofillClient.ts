export function autofillApiUrl(): string {
  if (typeof window !== 'undefined') {
    const host = window.location.hostname
    if (host === 'localhost' || host === '127.0.0.1') {
      return '/api/autofill'
    }
  }
  const base = import.meta.env.VITE_SUPABASE_URL
  return `${base}/functions/v1/autofill`
}

import type { AiQuota } from './aiUsageLimits'

export type AutofillQuota = AiQuota

export type AutofillResult = {
  completion: string | null
  quota: AutofillQuota
}

export class AutofillQuotaError extends Error {
  quota: AutofillQuota
  constructor(quota: AutofillQuota) {
    super('quota_exceeded')
    this.name = 'AutofillQuotaError'
    this.quota = quota
  }
}

export async function requestAutofillCompletion(args: {
  documentId: string
  prefix: string
  suffix?: string
  headers: Record<string, string>
  signal?: AbortSignal
}): Promise<AutofillResult> {
  const res = await fetch(autofillApiUrl(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...args.headers,
    },
    body: JSON.stringify({
      documentId: args.documentId,
      prefix: args.prefix,
      suffix: args.suffix,
    }),
    signal: args.signal,
  })

  const json = (await res.json()) as {
    completion?: string | null
    quota?: AutofillQuota
    error?: string
  }

  if (res.status === 429) {
    throw new AutofillQuotaError(
      json.quota ?? { used: 0, limit: 0, remaining: 0 },
    )
  }

  if (!res.ok) {
    throw new Error(json.error ?? `Autofill failed (${res.status})`)
  }

  return {
    completion: json.completion ?? null,
    quota: json.quota ?? { used: 0, limit: 0, remaining: 0 },
  }
}

export async function fetchAutofillQuotaClient(
  headers: Record<string, string>,
): Promise<AutofillQuota | null> {
  const res = await fetch(`${autofillApiUrl()}?quota=1`, {
    method: 'GET',
    headers,
  })
  if (!res.ok) return null
  const json = (await res.json()) as { quota?: AutofillQuota }
  return json.quota ?? null
}
