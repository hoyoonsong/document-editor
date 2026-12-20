import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { isAdminHost } from '../lib/padderHosts'
import { resolveSeo } from '../../seo/site'
import { applyDocumentSeo } from './applyDocumentSeo'

export function SeoHead() {
  const { pathname, search } = useLocation()

  useEffect(() => {
    const adminHost =
      typeof window !== 'undefined' && isAdminHost(window.location.hostname)
    applyDocumentSeo(resolveSeo(pathname, search, { adminHost }))
  }, [pathname, search])

  return null
}
