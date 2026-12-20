import { describe, expect, it } from 'vitest'
import { applySeoHtml } from '../../seo/html'
import {
  SITE_ORIGIN,
  jsonLdForPublicPage,
  resolveSeo,
} from '../../seo/site'

describe('resolveSeo', () => {
  it('indexes the public marketing pages with canonical URLs', () => {
    const home = resolveSeo('/')
    expect(home.indexable).toBe(true)
    expect(home.canonicalPath).toBe('/')
    expect(home.title).toContain('Padder')
    expect(home.robots).toContain('index')

    const pricing = resolveSeo('/pricing')
    expect(pricing.title).toBe('Pricing · Padder')
    expect(pricing.canonicalPath).toBe('/pricing')

    const orgs = resolveSeo('/organizations')
    expect(orgs.canonicalPath).toBe('/organizations')

    const privacy = resolveSeo('/privacy')
    expect(privacy.title).toBe('Privacy Policy · Padder')
    expect(privacy.canonicalPath).toBe('/privacy')
    expect(privacy.indexable).toBe(true)

    const support = resolveSeo('/support')
    expect(support.title).toBe('Support · Padder')
    expect(support.canonicalPath).toBe('/support')
    expect(support.indexable).toBe(true)
  })

  it('keeps product-tab titles on the home canonical', () => {
    const editor = resolveSeo('/', '?product=editor')
    expect(editor.title).toBe('Document editor · Padder')
    expect(editor.canonicalPath).toBe('/')
  })

  it('noindexes app, auth, share, and admin routes', () => {
    expect(resolveSeo('/dashboard').robots).toContain('noindex')
    expect(resolveSeo('/login').indexable).toBe(false)
    expect(resolveSeo('/d/abc123').indexable).toBe(false)
    expect(resolveSeo('/document/xyz').manageTitle).toBe(false)
    expect(resolveSeo('/settings').robots).toContain('noindex')
    expect(resolveSeo('/', '', { adminHost: true }).indexable).toBe(false)
  })
})

describe('structured data and HTML injection', () => {
  it('includes organization, software, and pricing FAQ schema', () => {
    const home = jsonLdForPublicPage('home')
    expect(JSON.stringify(home)).toContain(`${SITE_ORIGIN}/#organization`)
    const pricing = JSON.stringify(jsonLdForPublicPage('pricing'))
    expect(pricing).toContain('FAQPage')
    expect(pricing).toContain('Can I stay on Free?')
  })

  it('writes unique titles into route HTML', () => {
    const source = `<!doctype html><html><head><title>Padder</title></head><body><div id="root"></div></body></html>`
    const pricing = applySeoHtml(source, 'pricing')
    expect(pricing).toContain('<title>Pricing · Padder</title>')
    expect(pricing).toContain('https://www.padder.ai/pricing')
    expect(pricing).toContain('id="seo-noscript"')
    expect(pricing).not.toContain('<title>Padder</title>')

    const privacy = applySeoHtml(source, 'privacy')
    expect(privacy).toContain('<title>Privacy Policy · Padder</title>')
    expect(privacy).toContain('https://www.padder.ai/privacy')
    expect(privacy).toContain('Chrome Web Store Limited Use')
    expect(privacy).toContain('draft emails too')
    expect(privacy).not.toContain('Google Drive')

    const support = applySeoHtml(source, 'support')
    expect(support).toContain('<title>Support · Padder</title>')
    expect(support).toContain('https://www.padder.ai/support')
    expect(support).toContain('padder@neopply.com')
  })
})
