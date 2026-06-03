import { supabase } from './supabaseClient'

export async function openPremiumCheckout(): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await supabase.functions.invoke<{ url?: string }>(
    'create-checkout-session',
    { body: {} },
  )
  if (error) return { ok: false, error: error.message }
  if (!data?.url) return { ok: false, error: 'Checkout URL missing' }
  window.location.href = data.url
  return { ok: true }
}
