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
import type { Database } from '../types/database'

type Profile = Database['public']['Tables']['profiles']['Row']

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
  loading: boolean
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)

  const loadProfile = useCallback(async (user: User) => {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle()
    if (error) {
      console.error('profiles fetch:', error.message)
      setProfile(null)
      return
    }
    const authName = displayNameFromUser(user)
    if (data && authName && data.full_name !== authName) {
      const { error: updateErr } = await supabase
        .from('profiles')
        .update({ full_name: authName })
        .eq('id', user.id)
      if (!updateErr) {
        setProfile({ ...data, full_name: authName })
        return
      }
    }
    setProfile(data)
  }, [])

  const refreshProfile = useCallback(async () => {
    const currentUser = session?.user
    if (!currentUser) {
      setProfile(null)
      return
    }
    await loadProfile(currentUser)
  }, [session, loadProfile])

  useEffect(() => {
    let cancelled = false

    supabase.auth.getSession().then(({ data: { session: s } }) => {
      if (cancelled) return
      setSession(s)
      setLoading(false)
      if (s?.user) void loadProfile(s.user)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s)
      if (s?.user) void loadProfile(s.user)
      else setProfile(null)
    })

    return () => {
      cancelled = true
      subscription.unsubscribe()
    }
  }, [loadProfile])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
    setProfile(null)
  }, [])

  const value = useMemo<AuthState>(
    () => ({
      session,
      user: session?.user ?? null,
      profile,
      loading,
      signOut,
      refreshProfile,
    }),
    [session, profile, loading, signOut, refreshProfile],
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
