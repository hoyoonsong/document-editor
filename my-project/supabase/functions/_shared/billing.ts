import Stripe from 'https://esm.sh/stripe@14.21.0?target=deno'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import { stripeEnv } from './stripeEnv.ts'

export type PaidPlan = 'plus' | 'premium' | 'max'

export function envPriceIds(names: string[]): string[] {
  return names
    .map((name) => stripeEnv(name))
    .filter((value): value is string => Boolean(value))
}

export function planFromPriceId(priceId: string | undefined): PaidPlan | null {
  if (!priceId) return null
  if (envPriceIds(['STRIPE_PRICE_PLUS_ID', 'STRIPE_PRICE_PLUS_YEARLY_ID']).includes(priceId)) {
    return 'plus'
  }
  if (envPriceIds(['STRIPE_PRICE_MAX_ID', 'STRIPE_PRICE_MAX_YEARLY_ID']).includes(priceId)) {
    return 'max'
  }
  if (
    envPriceIds([
      'STRIPE_PRICE_PREMIUM_ID',
      'STRIPE_PRICE_PREMIUM_YEARLY_ID',
      'STRIPE_PRICE_ID',
    ]).includes(priceId)
  ) {
    return 'premium'
  }
  return null
}

export function planFromMetadata(value: string | undefined): PaidPlan | null {
  if (value === 'plus' || value === 'premium' || value === 'max') return value
  return null
}

export function isSchoolSubscription(metadata: Stripe.Metadata | null | undefined): boolean {
  return Boolean(metadata?.organization_id || metadata?.product === 'school_seats')
}

export function subscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
  const direct = invoice.subscription
  if (typeof direct === 'string' && direct) return direct
  if (direct && typeof direct === 'object' && 'id' in direct && direct.id) {
    return direct.id
  }
  const nested = (
    invoice as Stripe.Invoice & {
      parent?: { subscription_details?: { subscription?: string | { id?: string } | null } | null }
    }
  ).parent?.subscription_details?.subscription
  if (typeof nested === 'string' && nested) return nested
  if (nested && typeof nested === 'object' && nested.id) return nested.id
  return null
}

export async function applyPersonalSubscription(
  admin: ReturnType<typeof createClient>,
  args: {
    userId?: string | null
    customerId?: string | null
    subscriptionId: string
    plan: PaidPlan
  },
) {
  if (args.userId) {
    const { error } = await admin
      .from('profiles')
      .update({
        stripe_subscription_id: args.subscriptionId,
        subscription_tier: args.plan,
      })
      .eq('id', args.userId)
    if (error) throw error
    return
  }
  if (!args.customerId) return
  const { data: rows, error: lookupError } = await admin
    .from('profiles')
    .select('id')
    .eq('stripe_customer_id', args.customerId)
    .limit(1)
  if (lookupError) throw lookupError
  const id = rows?.[0]?.id
  if (!id) return
  const { error } = await admin
    .from('profiles')
    .update({
      stripe_subscription_id: args.subscriptionId,
      subscription_tier: args.plan,
    })
    .eq('id', id)
  if (error) throw error
}

export async function clearPersonalSubscription(
  admin: ReturnType<typeof createClient>,
  args: {
    userId?: string | null
    customerId?: string | null
  },
) {
  if (args.userId) {
    const { error } = await admin
      .from('profiles')
      .update({
        stripe_subscription_id: null,
        subscription_tier: 'free',
      })
      .eq('id', args.userId)
    if (error) throw error
    return
  }
  if (!args.customerId) return
  const { data: rows, error: lookupError } = await admin
    .from('profiles')
    .select('id')
    .eq('stripe_customer_id', args.customerId)
    .limit(1)
  if (lookupError) throw lookupError
  const id = rows?.[0]?.id
  if (!id) return
  const { error } = await admin
    .from('profiles')
    .update({
      stripe_subscription_id: null,
      subscription_tier: 'free',
    })
    .eq('id', id)
  if (error) throw error
}

export function subscriptionIsInactive(status: string | null | undefined): boolean {
  return status === 'canceled' || status === 'unpaid' || status === 'incomplete_expired'
}

export async function applySchoolSubscription(
  admin: ReturnType<typeof createClient>,
  args: {
    organizationId: string
    subscriptionId: string
    quantity: number
    status: string
  },
) {
  const { error } = await admin
    .from('organizations')
    .update({
      stripe_subscription_id: args.subscriptionId,
      seat_limit: Math.max(1, args.quantity),
      subscription_status: args.status,
    })
    .eq('id', args.organizationId)
  if (error) throw error
}
