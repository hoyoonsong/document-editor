import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import Stripe from 'https://esm.sh/stripe@14.21.0?target=deno'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import { corsJson, corsOptions } from '../_shared/cors.ts'
import { stripeSecretKey } from '../_shared/stripeEnv.ts'
import {
  applyPersonalSubscription,
  planFromMetadata,
  planFromPriceId,
} from '../_shared/billing.ts'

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

    let sessionId = ''
    try {
      const body = await req.json()
      sessionId = typeof body?.session_id === 'string' ? body.session_id : ''
    } catch {
      sessionId = ''
    }
    if (!sessionId.startsWith('cs_')) {
      return corsJson({ error: 'Checkout session missing' }, 400)
    }

    const jwt = authHeader.replace('Bearer ', '')
    const admin = createClient(supabaseUrl, serviceKey)
    const {
      data: { user },
      error: userErr,
    } = await admin.auth.getUser(jwt)
    if (userErr || !user) return corsJson({ error: 'Invalid session' }, 401)

    const stripe = new Stripe(stripeKey, {
      apiVersion: '2023-10-16',
      httpClient: Stripe.createFetchHttpClient(),
    })
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['subscription'],
    })

    if (session.metadata?.supabase_user_id !== user.id) {
      return corsJson({ error: 'Checkout session does not belong to this account' }, 403)
    }
    if (session.status !== 'complete') {
      return corsJson({ error: 'Checkout is not complete yet' }, 409)
    }
    if (
      session.payment_status &&
      session.payment_status !== 'paid' &&
      session.payment_status !== 'no_payment_required'
    ) {
      return corsJson({ error: 'Checkout payment is not complete yet' }, 409)
    }

    const subscription =
      typeof session.subscription === 'string'
        ? await stripe.subscriptions.retrieve(session.subscription)
        : session.subscription
    const subscriptionId = subscription?.id
    if (!subscriptionId) {
      return corsJson({ error: 'Subscription missing from checkout' }, 409)
    }

    const plan =
      planFromPriceId(subscription.items.data[0]?.price?.id) ??
      planFromMetadata(session.metadata?.plan)
    if (!plan) {
      return corsJson({ error: 'Could not determine the purchased plan' }, 409)
    }

    await applyPersonalSubscription(admin, {
      userId: user.id,
      customerId: typeof session.customer === 'string' ? session.customer : session.customer?.id,
      subscriptionId,
      plan,
    })

    return corsJson({
      tier: plan,
      stripe_subscription_id: subscriptionId,
    })
  } catch (e) {
    console.error(e)
    return corsJson({ error: String(e) }, 500)
  }
})
