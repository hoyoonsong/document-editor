import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { canUseAiAutofill, type FeaturePermissions } from '../lib/featurePermissions'
import { supabase } from '../lib/supabaseClient'

/** Fresh read of ai_autofill_enabled (admin toggles apply without full reload). */
export function useAiAutofillAccess(): { canUse: boolean; loading: boolean } {
  const { user, featurePermissions, loading: authLoading } = useAuth()
  const [resolved, setResolved] = useState<FeaturePermissions | null>(null)
  const [fetching, setFetching] = useState(true)

  useEffect(() => {
    if (!user) {
      setResolved(null)
      setFetching(false)
      return
    }
    let cancelled = false
    setFetching(true)
    void (async () => {
      const { data, error } = await supabase
        .from('user_feature_permissions')
        .select('ai_autofill_enabled, ai_report_visible, ai_agent_enabled')
        .eq('user_id', user.id)
        .maybeSingle()
      if (cancelled) return
      if (error) {
        setResolved(featurePermissions)
      } else {
        setResolved(data)
      }
      setFetching(false)
    })()
    return () => {
      cancelled = true
    }
  }, [user?.id, featurePermissions])

  const loading = authLoading || fetching
  const canUse = loading ? false : canUseAiAutofill(resolved ?? featurePermissions)

  return { canUse, loading }
}
