export type SubscriptionTier =
  | 'free'
  | 'plus'
  | 'premium'
  | 'max'
  | 'enterprise'

/** Must match `autofill_monthly_limit()` in 20250619010000_personal_plan_quotas.sql */
export const AUTOFILL_MONTHLY_LIMITS: Record<SubscriptionTier, number> = {
  free: 80,
  plus: 320,
  premium: 800,
  max: 2000,
  enterprise: 4000,
}

/** Must match `agent_monthly_unit_limit()` in 20250619010000_personal_plan_quotas.sql */
export const AGENT_MONTHLY_UNIT_LIMITS: Record<SubscriptionTier, number> = {
  free: 80,
  plus: 320,
  premium: 800,
  max: 2000,
  enterprise: 4000,
}

/** Must match `agent_usage_units()` divisor in 20250603200000_monthly_ai_quotas.sql */
export const AGENT_TOKENS_PER_UNIT = 1500

export type AiQuota = {
  used: number
  limit: number
  remaining: number
}

function knownTier(tier: string | null | undefined): SubscriptionTier {
  if (
    tier === 'plus' ||
    tier === 'premium' ||
    tier === 'max' ||
    tier === 'enterprise'
  ) {
    return tier
  }
  return 'free'
}

export function autofillMonthlyLimit(tier: string | null | undefined): number {
  return AUTOFILL_MONTHLY_LIMITS[knownTier(tier)]
}

export function agentMonthlyUnitLimit(tier: string | null | undefined): number {
  return AGENT_MONTHLY_UNIT_LIMITS[knownTier(tier)]
}

/** Rough developer cost per active user at full monthly cap (order of magnitude). */
export function estimateMonthlyAiCostUsd(tier: SubscriptionTier): {
  autofillUsd: number
  agentUsd: number
  totalUsd: number
} {
  const autofillCap = AUTOFILL_MONTHLY_LIMITS[tier]
  const agentCap = AGENT_MONTHLY_UNIT_LIMITS[tier]
  // Groq gpt-oss-120b auto complete ~$0.001 / completion (1.5k in + 80 out).
  const autofillUsd = Math.round(autofillCap * 0.001 * 100) / 100
  // OpenAI gpt-4o-mini agent ~$0.004 / unit (≈1.5k tokens in+out with tools).
  const agentUsd = Math.round(agentCap * 0.004 * 100) / 100
  return {
    autofillUsd,
    agentUsd,
    totalUsd: Math.round((autofillUsd + agentUsd) * 100) / 100,
  }
}
