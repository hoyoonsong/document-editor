export type SubscriptionTier = 'free' | 'premium' | 'enterprise'

/** Must match `autofill_monthly_limit()` in 20250603200000_monthly_ai_quotas.sql */
export const AUTOFILL_MONTHLY_LIMITS: Record<SubscriptionTier, number> = {
  free: 200,
  premium: 1000,
  enterprise: 2000,
}

/** Must match `agent_monthly_unit_limit()` in 20250603200000_monthly_ai_quotas.sql */
export const AGENT_MONTHLY_UNIT_LIMITS: Record<SubscriptionTier, number> = {
  free: 300,
  premium: 2000,
  enterprise: 3000,
}

/** Must match `agent_usage_units()` divisor in 20250603200000_monthly_ai_quotas.sql */
export const AGENT_TOKENS_PER_UNIT = 1500

export type AiQuota = {
  used: number
  limit: number
  remaining: number
}

export function autofillMonthlyLimit(tier: string | null | undefined): number {
  if (tier === 'premium' || tier === 'enterprise') {
    return AUTOFILL_MONTHLY_LIMITS[tier]
  }
  return AUTOFILL_MONTHLY_LIMITS.free
}

export function agentMonthlyUnitLimit(tier: string | null | undefined): number {
  if (tier === 'premium' || tier === 'enterprise') {
    return AGENT_MONTHLY_UNIT_LIMITS[tier]
  }
  return AGENT_MONTHLY_UNIT_LIMITS.free
}

/** Rough developer cost per active user at full monthly cap (order of magnitude). */
export function estimateMonthlyAiCostUsd(tier: SubscriptionTier): {
  autofillUsd: number
  agentUsd: number
  totalUsd: number
} {
  const autofillCap = AUTOFILL_MONTHLY_LIMITS[tier]
  const agentCap = AGENT_MONTHLY_UNIT_LIMITS[tier]
  // Groq llama-3.3-70b autofill ~$0.001 / completion (1.5k in + 80 out).
  const autofillUsd = Math.round(autofillCap * 0.001 * 100) / 100
  // OpenAI gpt-4o-mini agent ~$0.004 / unit (≈1.5k tokens in+out with tools).
  const agentUsd = Math.round(agentCap * 0.004 * 100) / 100
  return {
    autofillUsd,
    agentUsd,
    totalUsd: Math.round((autofillUsd + agentUsd) * 100) / 100,
  }
}
