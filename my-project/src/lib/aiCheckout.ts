import { supabase } from './supabaseClient'
import {
  type BillingInterval,
  type PaidPersonalPlanId,
} from './personalPlans'

async function readFunctionError(
  error: unknown,
  data: { error?: string } | null,
  fallback: string,
): Promise<string> {
  if (data?.error) return data.error
  if (error && typeof error === 'object' && 'context' in error) {
    try {
      const body = await (error as { context: Response }).context.json() as { error?: string }
      if (body?.error) return body.error
    } catch {
      // Keep the fallback when the function body is not JSON.
    }
  }
  if (error instanceof Error && error.message) return error.message
  return fallback
}

export async function openPlanCheckout(
  plan: PaidPersonalPlanId,
  interval: BillingInterval = 'month',
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await supabase.functions.invoke<{ url?: string; error?: string }>(
    'create-checkout-session',
    { body: { plan, interval } },
  )
  if (error || data?.error) {
    return { ok: false, error: await readFunctionError(error, data, 'Checkout failed') }
  }
  if (!data?.url) return { ok: false, error: 'Checkout URL missing' }
  window.location.href = data.url
  return { ok: true }
}

export async function openPremiumCheckout(): Promise<{ ok: true } | { ok: false; error: string }> {
  return openPlanCheckout('premium', 'month')
}

type PortalRequest = {
  flow?: 'manage' | 'update' | 'cancel'
  plan?: PaidPersonalPlanId
  interval?: BillingInterval
}

/** Stripe Customer Portal — change plan, update payment, cancel. */
export async function openBillingPortal(
  body: PortalRequest = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await supabase.functions.invoke<{ url?: string; error?: string }>(
    'create-billing-portal-session',
    { body },
  )
  if (error || data?.error) {
    return { ok: false, error: await readFunctionError(error, data, 'Billing portal failed') }
  }
  if (!data?.url) return { ok: false, error: 'Billing portal URL missing' }
  window.location.href = data.url
  return { ok: true }
}

/**
 * Manage for any tier: Customer Portal only when Stripe already has a subscription.
 * A paid app tier or saved customer ID is not enough, because complimentary access
 * and unfinished checkout leave the portal with nothing to manage.
 */
export async function openManageSubscription(args?: {
  hasStripeSubscription?: boolean
  plan?: PaidPersonalPlanId
  interval?: BillingInterval
  flow?: 'manage' | 'update' | 'cancel'
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (args?.hasStripeSubscription) {
    return openBillingPortal({
      flow: args.flow ?? (args.plan ? 'update' : 'manage'),
      plan: args.plan,
      interval: args.interval,
    })
  }
  window.location.href = '/pricing'
  return { ok: true }
}

export function hasStripeSubscription(
  subscriptionId: string | null | undefined,
): boolean {
  return Boolean(subscriptionId)
}
