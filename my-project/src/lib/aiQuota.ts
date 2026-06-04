import { supabase } from './supabaseClient'
import type { AiQuota } from './aiUsageLimits'

type QuotaRow = {
  used_this_month: number
  monthly_limit: number
  remaining: number
}

function mapQuota(row: QuotaRow): AiQuota {
  return {
    used: row.used_this_month,
    limit: row.monthly_limit,
    remaining: row.remaining,
  }
}

export async function fetchAutofillQuotaRpc(): Promise<AiQuota | null> {
  const { data: session } = await supabase.auth.getSession()
  const userId = session.session?.user?.id
  if (!userId) return null

  const { data, error } = await supabase.rpc('check_autofill_quota', {
    p_user_id: userId,
  })
  if (error || !data?.[0]) return null
  return mapQuota(data[0] as QuotaRow)
}

export async function fetchAgentQuotaRpc(): Promise<AiQuota | null> {
  const { data: session } = await supabase.auth.getSession()
  const userId = session.session?.user?.id
  if (!userId) return null

  const { data, error } = await supabase.rpc('check_agent_quota', {
    p_user_id: userId,
  })
  if (error || !data?.[0]) return null
  return mapQuota(data[0] as QuotaRow)
}

/** One agent stream step (counts toward monthly agent units via check_agent_quota). */
export async function logAgentUsageEvent(args: {
  userId: string
  documentId: string
  text?: string
  toolCalls?: unknown[]
  approxTokens?: number
}): Promise<boolean> {
  const approx =
    args.approxTokens ??
    Math.max(
      1,
      Math.round(
        ((args.text?.length ?? 0) + JSON.stringify(args.toolCalls ?? []).length) /
          4,
      ),
    )

  const { error } = await supabase.from('ai_usage_events').insert({
    user_id: args.userId,
    document_id: args.documentId,
    provider: 'openai',
    feature: 'agent',
    approx_tokens: approx,
  })
  if (error) {
    console.warn('[agent] usage insert:', error.message)
    return false
  }
  return true
}

/** Re-fetch quota after inserts (RPC may lag briefly behind the insert). */
export async function refreshAgentQuotaWithRetry(
  onUpdate: (quota: AiQuota) => void,
  delaysMs: number[] = [0, 400, 1200],
): Promise<void> {
  for (const delay of delaysMs) {
    if (delay > 0) await new Promise((r) => setTimeout(r, delay))
    const quota = await fetchAgentQuotaRpc()
    if (quota) onUpdate(quota)
  }
}
