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
