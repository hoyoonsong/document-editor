import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import Stripe from 'https://esm.sh/stripe@14.21.0?target=deno'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import { corsJson, corsOptions } from '../_shared/cors.ts'
import { publicSiteUrl } from '../_shared/site.ts'
import { stripeEnv, stripeSecretKey } from '../_shared/stripeEnv.ts'

const NOT_CONFIGURED = 'school_checkout_not_configured'

serve(async (req) => {
  if (req.method === 'OPTIONS') return corsOptions()

  try {
    const stripeKey = stripeSecretKey()
    const priceId = stripeEnv('STRIPE_SCHOOL_PRICE_ID')
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

    if (!stripeKey || !priceId) {
      return corsJson(
        {
          error: 'School seat billing is not connected yet',
          code: NOT_CONFIGURED,
        },
        503,
      )
    }

    const authHeader = req.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return corsJson({ error: 'Unauthorized' }, 401)
    }

    const body = (await req.json().catch(() => ({}))) as {
      organization_id?: string
      quantity?: number
    }
    const orgId = body.organization_id?.trim()
    const quantity = Math.max(1, Math.floor(Number(body.quantity) || 1))
    if (!orgId) return corsJson({ error: 'organization_id required' }, 400)

    const jwt = authHeader.replace('Bearer ', '')
    const admin = createClient(supabaseUrl, serviceKey)
    const {
      data: { user },
      error: userErr,
    } = await admin.auth.getUser(jwt)

    if (userErr || !user) return corsJson({ error: 'Invalid session' }, 401)

    const { data: membership } = await admin
      .from('organization_members')
      .select('role')
      .eq('org_id', orgId)
      .eq('user_id', user.id)
      .maybeSingle()

    if (membership?.role !== 'admin') {
      return corsJson({ error: 'Not an organization admin' }, 403)
    }

    const { data: org } = await admin
      .from('organizations')
      .select('id, stripe_customer_id, stripe_subscription_id, name')
      .eq('id', orgId)
      .maybeSingle()

    if (!org) return corsJson({ error: 'Organization not found' }, 404)

    const stripe = new Stripe(stripeKey, {
      apiVersion: '2023-10-16',
      httpClient: Stripe.createFetchHttpClient(),
    })

    const existingSubId = org.stripe_subscription_id as string | null | undefined
    if (existingSubId) {
      try {
        const existing = await stripe.subscriptions.retrieve(existingSubId)
        if (existing.status === 'active' || existing.status === 'trialing' || existing.status === 'past_due') {
          return corsJson({
            error: 'This organization already has a subscription.',
            code: 'already_subscribed',
          }, 409)
        }
      } catch {
        // Stale subscription IDs should not block a new checkout.
      }
    }

    let customerId = org.stripe_customer_id as string | null | undefined
    if (customerId) {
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
          error: 'This organization already has a subscription.',
          code: 'already_subscribed',
        }, 409)
      }
    }
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email ?? undefined,
        name: org.name ?? undefined,
        metadata: {
          supabase_user_id: user.id,
          organization_id: orgId,
        },
      })
      customerId = customer.id
      await admin
        .from('organizations')
        .update({ stripe_customer_id: customerId })
        .eq('id', orgId)
    }

    const site = publicSiteUrl(req, 'http://localhost:5176')

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: priceId, quantity }],
      success_url: `${site.replace(/\/$/, '')}/admin?checkout=success`,
      cancel_url: `${site.replace(/\/$/, '')}/admin?checkout=cancel`,
      metadata: {
        supabase_user_id: user.id,
        organization_id: orgId,
        product: 'school_seats',
      },
      subscription_data: {
        metadata: {
          organization_id: orgId,
          product: 'school_seats',
        },
      },
    })

    return corsJson({ url: session.url })
  } catch (e) {
    console.error(e)
    return corsJson({ error: String(e) }, 500)
  }
})
