import { createContext, runInContext } from 'node:vm'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const code = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../browser-extension/form-page-label.js'),
  'utf8',
)
const sandbox: {
  pickFormName: (opts: {
    heading?: string
    documentTitle?: string
    hostname?: string
    path?: string
  }) => string
  formPageTabLabel: (title: string, path: string, hostname?: string) => string
  sanitizeFormTabTitle: (raw: string) => string
} = {
  pickFormName: () => '',
  formPageTabLabel: () => '',
  sanitizeFormTabTitle: () => '',
}
runInContext(code, createContext(sandbox))

describe('form page names', () => {
  it('uses the page heading, and ignores the id in the URL', () => {
    expect(
      sandbox.pickFormName({
        heading: 'Writing Questions',
        documentTitle: 'Writing Questions | Common App',
        hostname: 'apply.commonapp.org',
        path: '/mycolleges/369/3418/10549',
      }),
    ).toBe('Writing Questions')
  })

  it('uses a long page heading as the form name', () => {
    expect(
      sandbox.pickFormName({
        heading: 'Fall Research Survey',
        documentTitle: 'Fall Research Survey | Qualtrics',
        hostname: 'qualtrics.com',
        path: '/jfe/form/SV_abc123XYZ',
      }),
    ).toBe('Fall Research Survey')
  })

  it('strips the site off a document title when there is no heading', () => {
    expect(
      sandbox.formPageTabLabel(
        'Cookie Klatch and Kwestions RSVP for Friday, 12/ - Google Forms',
        '/forms/d/e/abc123def456/viewform',
        'docs.google.com',
      ),
    ).toBe('Cookie Klatch and Kwestions RSVP for Friday, 12/')
  })

  it('uses a readable path word when the title is only the site', () => {
    expect(sandbox.formPageTabLabel('Neopply', '/programs/apply', 'www.neopply.com')).toBe(
      'Apply',
    )
    expect(sandbox.formPageTabLabel('Neopply', '/programs/profile', 'www.neopply.com')).toBe(
      'Profile',
    )
  })

  it('does not use a numeric URL segment as the name', () => {
    expect(
      sandbox.pickFormName({
        hostname: 'apply.commonapp.org',
        path: '/mycolleges/369/3418/10549',
      }),
    ).toBe('Mycolleges')
  })

  it('keeps a short model name and drops a numeric one', () => {
    expect(sandbox.sanitizeFormTabTitle('"Brown University Writing"')).toBe(
      'Brown University Writing',
    )
    expect(sandbox.sanitizeFormTabTitle('10549')).toBe('')
  })
})
