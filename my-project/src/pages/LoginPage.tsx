import { useNavigate, Link } from 'react-router-dom'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../auth/AuthProvider'

export function LoginPage() {
  const { user, loading } = useAuth()
  const navigate = useNavigate()
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!loading && user) navigate('/dashboard', { replace: true })
  }, [user, loading, navigate])

  const signInGoogle = useCallback(async () => {
    setErr(null)
    const origin = window.location.origin.replace(/\/$/, '')
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${origin}/dashboard`,
        queryParams: {
          access_type: 'offline',
          prompt: 'consent',
        },
        scopes: 'openid email profile',
      },
    })
    if (error) setErr(error.message)
  }, [])

  return (
    <div className="login-page">
      <header className="lander-topbar">
        <Link to="/" className="lander-brand">
          <img
            src="/logo.png"
            alt=""
            width={36}
            height={36}
            className="lander-brand__logo"
          />
          <span className="lander-brand__text">Padder</span>
        </Link>
      </header>
      <main className="login-main">
        <h1>Sign in</h1>
        <p>
          Use Google to continue. Drive access stays off until you opt in under
          Integrations.
        </p>
        <button type="button" className="lander-btn lander-btn--primary" onClick={() => void signInGoogle()}>
          Sign in with Google
        </button>
        {err ? <p className="lander-error">{err}</p> : null}
      </main>
    </div>
  )
}
