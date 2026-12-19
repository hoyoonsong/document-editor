import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { isAdminHost, mainSiteOrigin } from '../lib/padderHosts'
import { isPlatformAdmin, isSuperadmin } from '../lib/platformAdmin'

type Props = {
  children: React.ReactNode
  adminOnly?: boolean
  superadminOnly?: boolean
}

export function ProtectedRoute({ children, adminOnly, superadminOnly }: Props) {
  const { user, profile, loading } = useAuth()
  const location = useLocation()

  if (loading) {
    return (
      <div className="app-loading">
        <p>Loading…</p>
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  // Profile still hydrating — don't redirect away from /admin or /superadmin yet.
  if ((adminOnly || superadminOnly) && !profile) {
    return (
      <div className="app-loading">
        <p>Loading…</p>
      </div>
    )
  }

  if (superadminOnly && !isSuperadmin(profile?.role)) {
    return <Navigate to="/admin" replace />
  }

  if (adminOnly && !isPlatformAdmin(profile?.role)) {
    if (typeof window !== 'undefined' && isAdminHost(window.location.hostname)) {
      window.location.replace(mainSiteOrigin())
      return (
        <div className="app-loading">
          <p>Redirecting…</p>
        </div>
      )
    }
    return <Navigate to="/" replace />
  }

  return <>{children}</>
}
