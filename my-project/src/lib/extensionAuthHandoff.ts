/**
 * Hand off the Supabase session to the Jocument browser extension so the
 * form-field copilot can create/sync documents.
 */

import type { FeaturePermissions } from './featurePermissions'

export const JOCUMENT_AUTH_SESSION = 'doc-editor-auth:session'
export const JOCUMENT_AUTH_CLEAR = 'doc-editor-auth:clear'

export function isJocumentExtensionMarked(): boolean {
  if (typeof document === 'undefined') return false
  return (
    document.documentElement?.getAttribute('data-jocument-ext') === '1' ||
    document.documentElement?.getAttribute('data-doc-editor-paste-source-ext') ===
      '1'
  )
}

type SessionHandoff = {
  accessToken: string
  refreshToken?: string | null
  expiresAt?: number | null
  email?: string | null
  displayName?: string | null
  userId?: string | null
  subscriptionTier?: 'free' | 'plus' | 'premium' | 'max' | 'enterprise' | null
  featurePermissions?: FeaturePermissions | null
}

export function pushSessionToExtension(session: SessionHandoff | null): void {
  if (typeof window === 'undefined') return
  if (!session?.accessToken) {
    window.postMessage({ type: JOCUMENT_AUTH_CLEAR }, window.location.origin)
    return
  }

  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
  if (!supabaseUrl || !anonKey) return

  const payload = {
    type: JOCUMENT_AUTH_SESSION,
    accessToken: session.accessToken,
    refreshToken: session.refreshToken ?? null,
    expiresAt: session.expiresAt ?? null,
    email: session.email ?? null,
    displayName: session.displayName ?? null,
    userId: session.userId ?? null,
    subscriptionTier: session.subscriptionTier ?? null,
    featurePermissions: session.featurePermissions ?? null,
    supabaseUrl,
    anonKey,
    appOrigin: window.location.origin,
  }

  const post = () => window.postMessage(payload, window.location.origin)
  post()
  // Bridge may load after first getSession — retry briefly.
  window.setTimeout(post, 400)
  window.setTimeout(post, 1500)
}
