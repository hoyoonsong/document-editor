import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import Stripe from 'https://esm.sh/stripe@14.21.0?target=deno'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import {
  applyPersonalSubscription,
  applySchoolSubscription,
  clearPersonalSubscription,
  isSchoolSubscription,
  planFromMetadata,
  planFromPriceId,
  subscriptionIdFromInvoice,
  subscriptionIsInactive,
} from '../_shared/billing.ts'
import { stripeSecretKey, stripeWebhookSecret } from '../_shared/stripeEnv.ts'

async function syncPersonalSubscription(
  admin: ReturnType<typeof createClient>,
  sub: Stripe.Subscription,
) {
  const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id
  if (subscriptionIsInactive(sub.status)) {
    await clearPersonalSubscription(admin, {
      userId: sub.metadata?.supabase_user_id,
      customerId,
    })
    return
  }
  const priceId = sub.items.data[0]?.price?.id
  const plan = planFromPriceId(priceId) ?? planFromMetadata(sub.metadata?.plan)
  if (!plan) {
    throw new Error(`Unable to map subscription ${sub.id} to a personal plan`)
  }
  await applyPersonalSubscription(admin, {
    userId: sub.metadata?.supabase_user_id,
    customerId,
    subscriptionId: sub.id,
    plan,
  })
}

serve(async (req) => {
  const stripeKey = stripeSecretKey()
  const webhookSecret = stripeWebhookSecret()
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

  if (!stripeKey || !webhookSecret) {
    return new Response('Stripe webhook not configured', { status: 500 })
  }

  const stripe = new Stripe(stripeKey, {
    apiVersion: '2023-10-16',
    httpClient: Stripe.createFetchHttpClient(),
  })
  const signature = req.headers.get('stripe-signature')
  const body = await req.text()

  let event: Stripe.Event
  try {
    event = await stripe.webhooks.constructEventAsync(
      body,
      signature!,
      webhookSecret,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    )
  } catch (err) {
    console.error(err)
    return new Response(`Webhook Error: ${String(err)}`, { status: 400 })
  }

  const admin = createClient(supabaseUrl, serviceKey)

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object as Stripe.Checkout.Session
        if (session.payment_status && session.payment_status !== 'paid' && session.payment_status !== 'no_payment_required') {
          break
        }
        const subId =
          typeof session.subscription === 'string'
            ? session.subscription
            : session.subscription?.id
        if (!subId) break

        if (isSchoolSubscription(session.metadata)) {
          const orgId = session.metadata?.organization_id
          if (!orgId) break
          const full = await stripe.checkout.sessions.retrieve(session.id, {
            expand: ['line_items'],
          })
          const quantity = full.line_items?.data[0]?.quantity ?? 1
          await applySchoolSubscription(admin, {
            organizationId: orgId,
            subscriptionId: subId,
            quantity,
            status: 'active',
          })
          break
        }

        const sub = await stripe.subscriptions.retrieve(subId)
        await syncPersonalSubscription(admin, sub)
        break
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'invoice.paid': {
        let sub: Stripe.Subscription
        if (event.type === 'invoice.paid') {
          const invoiceSubId = subscriptionIdFromInvoice(event.data.object as Stripe.Invoice)
          if (!invoiceSubId) break
          sub = await stripe.subscriptions.retrieve(invoiceSubId)
        } else {
          sub = event.data.object as Stripe.Subscription
        }
        if (!sub.id) break
        if (isSchoolSubscription(sub.metadata)) {
          const orgId = sub.metadata?.organization_id
          if (!orgId) break
          await applySchoolSubscription(admin, {
            organizationId: orgId,
            subscriptionId: sub.id,
            quantity: sub.items.data[0]?.quantity ?? 1,
            status: sub.status,
          })
          break
        }
        await syncPersonalSubscription(admin, sub)
        break
      }
      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice
        console.error('invoice.payment_failed', invoice.id)
        const invoiceSubId = subscriptionIdFromInvoice(invoice)
        if (!invoiceSubId) break
        const sub = await stripe.subscriptions.retrieve(invoiceSubId)
        if (isSchoolSubscription(sub.metadata)) {
          const orgId = sub.metadata?.organization_id
          if (!orgId) break
          await applySchoolSubscription(admin, {
            organizationId: orgId,
            subscriptionId: sub.id,
            quantity: sub.items.data[0]?.quantity ?? 1,
            status: sub.status,
          })
          break
        }
        if (subscriptionIsInactive(sub.status)) {
          await syncPersonalSubscription(admin, sub)
        }
        break
      }
      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription
        if (isSchoolSubscription(sub.metadata)) {
          const orgId = sub.metadata?.organization_id
          if (orgId) {
            const { error } = await admin
              .from('organizations')
              .update({
                stripe_subscription_id: null,
                subscription_status: 'canceled',
              })
              .eq('id', orgId)
            if (error) throw error
          }
          break
        }
        await clearPersonalSubscription(admin, {
          userId: sub.metadata?.supabase_user_id,
          customerId: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id,
        })
        break
      }
      default:
        break
    }
  } catch (e) {
    console.error(e)
    return new Response(String(e), { status: 500 })
  }

  return new Response(JSON.stringify({ received: true }), {
    headers: { 'Content-Type': 'application/json' },
  })
})
