export type PersonalPlanId = 'free' | 'plus' | 'premium' | 'max'
export type PaidPersonalPlanId = Exclude<PersonalPlanId, 'free'>
export type BillingInterval = 'month' | 'year'

/** Yearly billing charges 10 months, matching Cursor's two-months-free discount. */
export const YEARLY_MONTHS_PAID = 10

export type PersonalPlan = {
  id: PersonalPlanId
  name: string
  priceUsd: number
  multiplier: number
  featured?: boolean
  unlock: string
  unlockDetail: string
  features: string[]
}

/** Personal plans shown on /pricing. Each paid tier unlocks a new writing tool. */
export const PERSONAL_PLANS: PersonalPlan[] = [
  {
    id: 'free',
    name: 'Free',
    priceUsd: 0,
    multiplier: 1,
    unlock: 'Workspace',
    unlockDetail: 'Editor, extension, and limited AI',
    features: [
      'Document editor',
      'Chrome extension',
      'Form fill, form editor, and sync',
      'AI writing report',
      'Limited auto complete',
      'Limited Agent',
    ],
  },
  {
    id: 'plus',
    name: 'Plus',
    priceUsd: 4,
    multiplier: 4,
    unlock: 'Source citer',
    unlockDetail: 'Cite sources as you write',
    features: [
      'Everything in Free',
      'Source citer',
      '4x auto complete and Agent',
    ],
  },
  {
    id: 'premium',
    name: 'Premium',
    priceUsd: 8,
    multiplier: 10,
    featured: true,
    unlock: 'Research bot',
    unlockDetail: 'Research while you write',
    features: [
      'Everything in Plus',
      'Research bot',
      '10x auto complete and Agent',
    ],
  },
  {
    id: 'max',
    name: 'Max',
    priceUsd: 20,
    multiplier: 25,
    unlock: 'Writing-style memory',
    unlockDetail: 'Auto complete and Agent write like you',
    features: [
      'Everything in Premium',
      'Writing-style memory',
      '25x auto complete and Agent',
    ],
  },
]

export function yearlyPlanUsd(monthlyUsd: number): number {
  return monthlyUsd * YEARLY_MONTHS_PAID
}

export function planPriceUsd(
  plan: PersonalPlan,
  interval: BillingInterval,
): number {
  if (plan.priceUsd === 0) return 0
  return interval === 'year' ? yearlyPlanUsd(plan.priceUsd) : plan.priceUsd
}

export function formatPlanUsd(amount: number): string {
  return amount.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  })
}

export function isPaidPersonalPlan(
  tier: string | null | undefined,
): tier is PaidPersonalPlanId {
  return tier === 'plus' || tier === 'premium' || tier === 'max'
}

export function isPaidTier(tier: string | null | undefined): boolean {
  return isPaidPersonalPlan(tier) || tier === 'enterprise'
}
