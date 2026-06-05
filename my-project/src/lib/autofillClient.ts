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
import { supabase } from './supabaseClient'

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
  workspaceTabId?: string | null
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
      workspaceTabId: args.workspaceTabId ?? null,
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

const MAX_ACCEPTED_TEXT = 500

/** Log when the user presses Tab to accept an inline autofill suggestion. */
export async function logAutofillAcceptance(args: {
  documentId: string
  workspaceTabId: string | null
  acceptedText: string
}): Promise<boolean> {
  const text = args.acceptedText.trim()
  if (!text) return false

  const { data: session } = await supabase.auth.getSession()
  const userId = session.session?.user?.id
  if (!userId) return false

  const { error } = await supabase.from('ai_usage_events').insert({
    user_id: userId,
    document_id: args.documentId,
    provider: 'groq',
    feature: 'autofill',
    workspace_tab_id: args.workspaceTabId,
    accepted_text: text.slice(0, MAX_ACCEPTED_TEXT),
    approx_tokens: Math.max(1, Math.round(text.length / 4)),
  })

  if (error) {
    console.warn('[autofill] acceptance log:', error.message)
    return false
  }
  return true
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
