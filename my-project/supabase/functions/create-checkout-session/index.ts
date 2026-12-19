import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import Stripe from 'https://esm.sh/stripe@14.21.0?target=deno'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import { corsJson, corsOptions } from '../_shared/cors.ts'
import { publicSiteUrl } from '../_shared/site.ts'
import { stripeEnv, stripeSecretKey } from '../_shared/stripeEnv.ts'

type PaidPlan = 'plus' | 'premium' | 'max'
type BillingInterval = 'month' | 'year'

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

function parseInterval(value: unknown): BillingInterval {
  return value === 'year' ? 'year' : 'month'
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
    let interval: BillingInterval = 'month'
    try {
      const body = await req.json()
      plan = parsePlan(body?.plan)
      interval = parseInterval(body?.interval)
    } catch {
      plan = null
      interval = 'month'
    }
    if (!plan) {
      return corsJson({ error: 'Choose Plus, Premium, or Max to check out.' }, 400)
    }

    const priceId = priceIdForPlan(plan, interval)
    if (!priceId) {
      return corsJson({ error: `Stripe price missing for ${plan} ${interval}` }, 500)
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
      .select('stripe_customer_id, stripe_subscription_id, subscription_tier')
      .eq('id', user.id)
      .maybeSingle()

    const stripe = new Stripe(stripeKey, { apiVersion: '2023-10-16', httpClient: Stripe.createFetchHttpClient() })

    const existingSubId = profile?.stripe_subscription_id as string | null | undefined
    if (existingSubId) {
      try {
        const existing = await stripe.subscriptions.retrieve(existingSubId)
        if (existing.status === 'active' || existing.status === 'trialing' || existing.status === 'past_due') {
          return corsJson({
            error: 'You already have a subscription. Switch plans from Pricing.',
            code: 'already_subscribed',
          }, 409)
        }
      } catch {
        // Stale subscription IDs should not block a new checkout.
      }
    }

    let customerId = profile?.stripe_customer_id as string | null | undefined
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email ?? undefined,
        metadata: { supabase_user_id: user.id },
      })
      customerId = customer.id
      await admin
        .from('profiles')
        .update({ stripe_customer_id: customerId })
        .eq('id', user.id)
    } else {
      const existing = await stripe.subscriptions.list({
        customer: customerId,
        status: 'all',
        limit: 10,
      })
      const blocking = existing.data.find((sub) =>
        sub.status === 'active' || sub.status === 'trialing' || sub.status === 'past_due'
      )
      if (blocking) {
        return corsJson({
          error: 'You already have a subscription. Switch plans from Pricing.',
          code: 'already_subscribed',
        }, 409)
      }
    }

    const site = publicSiteUrl(req)

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${site.replace(/\/$/, '')}/pricing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site.replace(/\/$/, '')}/pricing?checkout=cancel`,
      metadata: { supabase_user_id: user.id, plan, interval },
      subscription_data: { metadata: { supabase_user_id: user.id, plan, interval } },
    })

    return corsJson({ url: session.url })
  } catch (e) {
    console.error(e)
    return corsJson({ error: String(e) }, 500)
  }
})
