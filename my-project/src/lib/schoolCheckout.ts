import { supabase } from './supabaseClient'

export const SCHOOL_CHECKOUT_NOT_CONFIGURED = 'school_checkout_not_configured'

type CheckoutPayload = {
  url?: string
  error?: string
  code?: string
}

async function readFunctionsErrorPayload(
  error: { context?: unknown; message: string },
): Promise<CheckoutPayload | null> {
  const ctx = error.context
  if (!ctx || typeof ctx !== 'object') return null
  if (!('json' in ctx) || typeof (ctx as { json?: unknown }).json !== 'function') {
    return null
  }
  try {
    return (await (ctx as Response).json()) as CheckoutPayload
  } catch {
    return null
  }
}

export async function openSchoolSeatCheckout(args: {
  organizationId: string
  quantity: number
}): Promise<
  | { ok: true }
  | { ok: false; error: string; code?: string }
> {
  const quantity = Math.max(1, Math.floor(args.quantity))
  const { data, error } = await supabase.functions.invoke<CheckoutPayload>(
    'create-school-checkout-session',
    {
      body: {
        organization_id: args.organizationId,
        quantity,
      },
    },
  )

  const payload = data ?? (error ? await readFunctionsErrorPayload(error) : null)

  if (payload?.code === SCHOOL_CHECKOUT_NOT_CONFIGURED || payload?.error) {
    return {
      ok: false,
      error: payload.error ?? 'School checkout is not configured yet',
      code: payload.code ?? SCHOOL_CHECKOUT_NOT_CONFIGURED,
    }
  }
  if (error) {
    const msg = error.message.toLowerCase()
    if (msg.includes('503') || msg.includes('not configured') || msg.includes('failed')) {
      return {
        ok: false,
        error: 'School seat billing is not connected yet',
        code: SCHOOL_CHECKOUT_NOT_CONFIGURED,
      }
    }
    return { ok: false, error: error.message }
  }
  if (!payload?.url) {
    return {
      ok: false,
      error: 'Checkout URL missing',
      code: SCHOOL_CHECKOUT_NOT_CONFIGURED,
    }
  }
  window.location.href = payload.url
  return { ok: true }
}
