import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import Stripe from 'https://esm.sh/stripe@14.21.0?target=deno'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import { corsJson, corsOptions } from '../_shared/cors.ts'
import { publicSiteUrl } from '../_shared/site.ts'
import { stripeEnv, stripeSecretKey } from '../_shared/stripeEnv.ts'

type PaidPlan = 'plus' | 'premium' | 'max'
type BillingInterval = 'month' | 'year'
type PortalFlow = 'manage' | 'update' | 'cancel'

function priceIdForPlan(plan: PaidPlan, interval: BillingInterval): string | undefined {
  if (plan === 'plus') {
    return interval === 'year'
      ? stripeEnv('STRIPE_PRICE_PLUS_YEARLY_ID')
      : stripeEnv('STRIPE_PRICE_PLUS_ID')
  }
  if (plan === 'max') {
    return interval === 'year'
      ? stripeEnv('STRIPE_PRICE_MAX_YEARLY_ID')
      : stripeEnv('STRIPE_PRICE_MAX_ID')
  }
  return interval === 'year'
    ? stripeEnv('STRIPE_PRICE_PREMIUM_YEARLY_ID')
    : (stripeEnv('STRIPE_PRICE_PREMIUM_ID') ?? stripeEnv('STRIPE_PRICE_ID'))
}

function parsePlan(value: unknown): PaidPlan | null {
  if (value === 'plus' || value === 'max' || value === 'premium') return value
  return null
}

function parseInterval(value: unknown): BillingInterval | null {
  if (value === 'year' || value === 'month') return value
  return null
}

function parseFlow(value: unknown): PortalFlow {
  if (value === 'cancel' || value === 'update' || value === 'manage') return value
  return 'manage'
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return corsOptions()

  try {
    const stripeKey = stripeSecretKey()
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

    if (!stripeKey) {
      return corsJson({ error: 'Stripe not configured' }, 500)
    }

    const authHeader = req.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return corsJson({ error: 'Unauthorized' }, 401)
    }

    let plan: PaidPlan | null = null
    let interval: BillingInterval | null = null
    let flow: PortalFlow = 'manage'
    try {
      const body = await req.json()
      plan = parsePlan(body?.plan)
      interval = parseInterval(body?.interval)
      flow = parseFlow(body?.flow)
      if (plan) flow = 'update'
    } catch {
      flow = 'manage'
    }

    const jwt = authHeader.replace('Bearer ', '')
    const admin = createClient(supabaseUrl, serviceKey)
    const {
      data: { user },
      error: userErr,
    } = await admin.auth.getUser(jwt)

    if (userErr || !user) return corsJson({ error: 'Invalid session' }, 401)

    const { data: profile } = await admin
      .from('profiles')
      .select('stripe_customer_id, stripe_subscription_id, email, full_name')
      .eq('id', user.id)
      .maybeSingle()

    const stripe = new Stripe(stripeKey, {
      apiVersion: '2023-10-16',
      httpClient: Stripe.createFetchHttpClient(),
    })

    const customerId = profile?.stripe_customer_id as string | null | undefined
    const subscriptionId = profile?.stripe_subscription_id as string | null | undefined
    if (!customerId || !subscriptionId) {
      return corsJson({ error: 'No active subscription to manage' }, 409)
    }

    if (profile?.full_name) {
      await stripe.customers.update(customerId, { name: profile.full_name })
    }

    const site = publicSiteUrl(req)
    const returnPath =
      flow === 'manage' ? '/settings' : '/pricing?checkout=switched'
    const returnUrl = `${site.replace(/\/$/, '')}${returnPath}`

    const sessionParams: Stripe.BillingPortal.SessionCreateParams = {
      customer: customerId,
      return_url: returnUrl,
    }

    if (flow === 'cancel') {
      sessionParams.flow_data = {
        type: 'subscription_cancel',
        subscription_cancel: { subscription: subscriptionId },
        after_completion: {
          type: 'redirect',
          redirect: { return_url: returnUrl },
        },
      }
    } else if (flow === 'update' && plan) {
      const subscription = await stripe.subscriptions.retrieve(subscriptionId)
      const item = subscription.items.data[0]
      if (!item) {
        return corsJson({ error: 'Subscription item missing' }, 409)
      }
      const currentInterval =
        item.price.recurring?.interval === 'year' ? 'year' : 'month'
      const priceId = priceIdForPlan(plan, interval ?? currentInterval)
      if (!priceId) {
        return corsJson({ error: `Stripe price missing for ${plan}` }, 500)
      }
      sessionParams.flow_data = {
        type: 'subscription_update_confirm',
        subscription_update_confirm: {
          subscription: subscriptionId,
          items: [{ id: item.id, price: priceId, quantity: 1 }],
        },
        after_completion: {
          type: 'redirect',
          redirect: { return_url: returnUrl },
        },
      }
    }

    const session = await stripe.billingPortal.sessions.create(sessionParams)
    return corsJson({ url: session.url })
  } catch (e) {
    console.error(e)
    return corsJson({ error: String(e) }, 500)
  }
})
