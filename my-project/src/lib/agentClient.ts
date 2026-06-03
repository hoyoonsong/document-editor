import type { AiQuota } from './aiUsageLimits'

export function agentChatApiUrl(): string {
  if (typeof window !== 'undefined') {
    const host = window.location.hostname
    if (host === 'localhost' || host === '127.0.0.1') {
      return '/api/agent-chat'
    }
  }
  const base = import.meta.env.VITE_SUPABASE_URL
  return `${base}/functions/v1/agent-chat`
}

export async function fetchAgentQuotaClient(
  headers: Record<string, string>,
): Promise<AiQuota | null> {
  const res = await fetch(`${agentChatApiUrl()}?quota=1`, {
    method: 'GET',
    headers,
  })
  if (!res.ok) return null
  const json = (await res.json()) as { quota?: AiQuota }
  return json.quota ?? null
}
