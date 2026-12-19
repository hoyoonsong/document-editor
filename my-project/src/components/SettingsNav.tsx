import { Link, useLocation } from 'react-router-dom'

const LINKS = [
  { to: '/settings', label: 'Settings', end: true },
  { to: '/settings/saved-details', label: 'Saved details', end: false },
  { to: '/settings/autofill', label: 'Writing samples', end: false },
  { to: '/settings/integrations', label: 'Integrations', end: false },
] as const

export function SettingsNav() {
  const { pathname } = useLocation()

  return (
    <nav className="settings-nav" aria-label="Settings sections">
      {LINKS.map((link) => {
        const active = link.end
          ? pathname === link.to
          : pathname === link.to || pathname.startsWith(`${link.to}/`)
        return (
          <Link
            key={link.to}
            to={link.to}
            className={`settings-nav__link${active ? ' is-active' : ''}`}
          >
            {link.label}
          </Link>
        )
      })}
    </nav>
  )
}
