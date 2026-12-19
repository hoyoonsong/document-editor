import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabaseClient'
import { pushSessionToExtension } from '../lib/extensionAuthHandoff'
import { editorAuthorDisplayName } from '../lib/editorAuthor'
import type { FeaturePermissions } from '../lib/featurePermissions'
import { acceptSchoolInvite } from '../lib/schoolOrg'
import type { Database } from '../types/database'

type Profile = Database['public']['Tables']['profiles']['Row']

type ProfileWithPermissions = Profile & {
  user_feature_permissions?:
    | FeaturePermissions
    | FeaturePermissions[]
    | null
}

function featurePermissionsFromProfile(
  row: ProfileWithPermissions | null,
): FeaturePermissions | null {
  if (!row?.user_feature_permissions) return null
  const p = row.user_feature_permissions
  return Array.isArray(p) ? (p[0] ?? null) : p
}

function displayNameFromUser(user: User): string | null {
  const meta = user.user_metadata as Record<string, unknown>
  const raw =
    typeof meta.full_name === 'string'
      ? meta.full_name
      : typeof meta.name === 'string'
        ? meta.name
        : null
  const name = raw?.trim()
  return name || null
}

type AuthState = {
  session: Session | null
  user: User | null
  profile: Profile | null
  featurePermissions: FeaturePermissions | null
  loading: boolean
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [featurePermissions, setFeaturePermissions] =
    useState<FeaturePermissions | null>(null)
  const [loading, setLoading] = useState(true)

  const applyProfileRow = useCallback((row: ProfileWithPermissions | null) => {
    if (!row) {
      setProfile(null)
      setFeaturePermissions(null)
      return
    }
    const { user_feature_permissions: _perms, ...profileRow } = row
    setProfile(profileRow)
    setFeaturePermissions(featurePermissionsFromProfile(row))
  }, [])

  const loadProfile = useCallback(async (user: User) => {
    // Attach pending school invites before reading the profile.
    const inviteResult = await acceptSchoolInvite()
    if (!inviteResult.ok) {
      console.warn('school invite accept:', inviteResult.error)
    }

    const { data, error } = await supabase
      .from('profiles')
      .select(
        '*, user_feature_permissions(ai_autofill_enabled, ai_report_visible, ai_agent_enabled)',
      )
      .eq('id', user.id)
      .maybeSingle()
    if (error) {
      console.error('profiles fetch:', error.message)
      applyProfileRow(null)
      return
    }
    const row = data as ProfileWithPermissions | null
    const authName = displayNameFromUser(user)
    if (row && authName && row.full_name !== authName) {
      const { error: updateErr } = await supabase
        .from('profiles')
        .update({ full_name: authName })
        .eq('id', user.id)
      if (!updateErr) {
        applyProfileRow({ ...row, full_name: authName })
        return
      }
    }
    applyProfileRow(row)
  }, [applyProfileRow])

  const refreshProfile = useCallback(async () => {
    const currentUser = session?.user
    if (!currentUser) {
      applyProfileRow(null)
      return
    }
    await loadProfile(currentUser)
  }, [session, loadProfile])

  const handoffSession = useCallback(
    (
      s: Session | null,
      perms?: FeaturePermissions | null,
      accountName?: string | null,
      subscriptionTier?: Profile['subscription_tier'] | null,
    ) => {
      if (!s?.access_token) {
        pushSessionToExtension(null)
        return
      }
      const named = accountName?.trim()
      pushSessionToExtension({
        accessToken: s.access_token,
        refreshToken: s.refresh_token ?? null,
        expiresAt: s.expires_at ? s.expires_at * 1000 : null,
        email: s.user?.email ?? null,
        displayName: named && named !== 'User' ? named : null,
        userId: s.user?.id ?? null,
        subscriptionTier: subscriptionTier ?? null,
        featurePermissions: perms ?? null,
      })
    },
    [],
  )

  useEffect(() => {
    let cancelled = false

    void (async () => {
      const { data: { session: s } } = await supabase.auth.getSession()
      if (cancelled) return
      setSession(s)
      handoffSession(s, null, s?.user ? editorAuthorDisplayName(null, s.user) : null)
      // Wait for profile before clearing loading — otherwise admin routes
      // briefly see role=null and bounce to home on reload.
      if (s?.user) await loadProfile(s.user)
      if (!cancelled) setLoading(false)
    })()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s)
      handoffSession(s, null, s?.user ? editorAuthorDisplayName(null, s.user) : null)
      if (s?.user) void loadProfile(s.user)
      else applyProfileRow(null)
    })

    return () => {
      cancelled = true
      subscription.unsubscribe()
    }
  }, [loadProfile, applyProfileRow, handoffSession])

  // Re-push when the profile name, plan, or admin feature toggles finish loading.
  useEffect(() => {
    if (!session?.access_token) return
    const accountName = editorAuthorDisplayName(profile, session.user)
    handoffSession(
      session,
      featurePermissions,
      accountName,
      profile?.subscription_tier ?? null,
    )
  }, [session, profile, featurePermissions, handoffSession])

  const signOut = useCallback(async () => {
    pushSessionToExtension(null)
    await supabase.auth.signOut()
    applyProfileRow(null)
  }, [applyProfileRow])

  const value = useMemo<AuthState>(
    () => ({
      session,
      user: session?.user ?? null,
      profile,
      featurePermissions,
      loading,
      signOut,
      refreshProfile,
    }),
    [session, profile, featurePermissions, loading, signOut, refreshProfile],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

/* eslint-disable react-refresh/only-export-components -- hooks colocated with provider */
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

export function useOptionalAuth() {
  return useContext(AuthContext)
}
