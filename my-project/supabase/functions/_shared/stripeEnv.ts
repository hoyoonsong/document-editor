/** Live mode reads the STRIPE_LIVE_* secrets already stored for cutover. */
export function stripeLiveMode(): boolean {
  return Deno.env.get('STRIPE_MODE') === 'live'
}

export function stripeSecretKey(): string | undefined {
  return stripeLiveMode()
    ? Deno.env.get('STRIPE_LIVE_SECRET_KEY')
    : Deno.env.get('STRIPE_SECRET_KEY')
}

export function stripeWebhookSecret(): string | undefined {
  return stripeLiveMode()
    ? Deno.env.get('STRIPE_LIVE_WEBHOOK_SECRET')
    : Deno.env.get('STRIPE_WEBHOOK_SECRET')
}

export function stripeEnv(name: string): string | undefined {
  if (stripeLiveMode()) {
    const liveName = name.startsWith('STRIPE_')
      ? `STRIPE_LIVE_${name.slice('STRIPE_'.length)}`
      : name
    return Deno.env.get(liveName) ?? Deno.env.get(name)
  }
  return Deno.env.get(name)
}
