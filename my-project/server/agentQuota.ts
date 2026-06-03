import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiQuota } from '../src/lib/aiUsageLimits'

type QuotaRow = {
  allowed: boolean
  used_this_month: number
  monthly_limit: number
  remaining: number
}

function mapQuotaRow(row: QuotaRow): AiQuota {
  return {
    used: row.used_this_month,
    limit: row.monthly_limit,
    remaining: row.remaining,
  }
}

export async function checkAgentQuota(
  userClient: SupabaseClient,
  userId: string,
): Promise<
  | { ok: true; quota: AiQuota }
  | { ok: false; status: number; error: string; quota: AiQuota }
> {
  const { data, error } = await userClient.rpc('check_agent_quota', {
    p_user_id: userId,
  })
  if (error) {
    return {
      ok: false,
      status: 500,
      error: error.message,
      quota: { used: 0, limit: 0, remaining: 0 },
    }
  }
  const row = (data as QuotaRow[] | null)?.[0]
  if (!row) {
    return {
      ok: false,
      status: 500,
      error: 'quota check failed',
      quota: { used: 0, limit: 0, remaining: 0 },
    }
  }
  const quota = mapQuotaRow(row)
  if (!row.allowed) {
    return {
      ok: false,
      status: 429,
      error: 'quota_exceeded',
      quota,
    }
  }
  return { ok: true, quota }
}

export async function fetchAgentQuota(
  userClient: SupabaseClient,
  userId: string,
): Promise<AiQuota | null> {
  const { data, error } = await userClient.rpc('check_agent_quota', {
    p_user_id: userId,
  })
  if (error || !data?.[0]) return null
  return mapQuotaRow(data[0] as QuotaRow)
}
