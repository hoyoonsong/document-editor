/** Canonical production origin. Apex padder.ai redirects here. */
export const SITE_ORIGIN = 'https://www.padder.ai'
export const SITE_NAME = 'Padder'
export const SITE_TAGLINE = 'Writing with AI, not by AI.'
export const CONTACT_EMAIL = 'hoyoon@stanford.edu'
export const OG_IMAGE_PATH = '/og.png'
export const OG_IMAGE_WIDTH = 1200
export const OG_IMAGE_HEIGHT = 630

export type PublicPageId =
  | 'home'
  | 'pricing'
  | 'organizations'
  | 'privacy'
  | 'support'

export type SeoDocument = {
  title: string
  description: string
  path: string
  canonicalPath: string
  robots: string
  indexable: boolean
  manageTitle: boolean
  jsonLd: Record<string, unknown> | null
  noscriptHtml: string
}

export type PublicPageSeo = {
  id: PublicPageId
  path: string
  title: string
  description: string
  noscriptHtml: string
}

const PRIVATE_PREFIXES = [
  '/dashboard',
  '/document',
  '/settings',
  '/admin',
  '/superadmin',
  '/login',
  '/schools',
  '/d/',
] as const

export const HOME_PAGE: PublicPageSeo = {
  id: 'home',
  path: '/',
  title: 'Padder — A smarter way to write',
  description:
    'Padder is an AI writing workspace for applications, forms, and documents. Fill forms in one click, draft with an agent, and keep a transparent AI writing report.',
  noscriptHtml: `
    <h1>A smarter way to write</h1>
    <p>Padder helps students and writers use AI on applications, online forms, scholarship essays, and documents. ${SITE_TAGLINE}</p>
    <h2>Chrome extension</h2>
    <p>Fill the form in one click. Padder remembers form answers. Draft, comment, share, and rewrite on the form. Forms sync with your document.</p>
    <h2>Document editor</h2>
    <p>Built for writers in the AI world. A Word-style editor with auto complete, comments, sharing, and an AI agent.</p>
    <h2>Schools</h2>
    <p>Keep teaching your way. Padder for Schools sets classroom AI rules and shows an AI report down to the source, including pasted text, AI usage, tutor help, and watermarks.</p>
    <nav>
      <a href="/pricing">Pricing</a>
      <a href="/organizations">Organizations</a>
      <a href="/privacy">Privacy</a>
      <a href="/login">Sign in</a>
    </nav>
  `.trim(),
}

export const PRICING_PAGE: PublicPageSeo = {
  id: 'pricing',
  path: '/pricing',
  title: 'Pricing · Padder',
  description:
    'Padder plans: Free includes the editor, Chrome extension, and AI writing report. Plus is $4/month, Premium $8/month, and Max $20/month. Yearly billing is two months free.',
  noscriptHtml: `
    <h1>Each plan unlocks a new writing tool</h1>
    <p>Free is the workspace. Plus cites sources. Premium researches with you. Max remembers your voice.</p>
    <h2>Free — $0/month</h2>
    <p>Document editor, Chrome extension, form fill, form editor, and sync, AI writing report, limited auto complete, and limited Agent.</p>
    <h2>Plus — $4/month or $40/year</h2>
    <p>Everything in Free, Source citer when it ships, and 4x auto complete and Agent.</p>
    <h2>Premium — $8/month or $80/year</h2>
    <p>Everything in Plus, Research bot when it ships, and 10x auto complete and Agent.</p>
    <h2>Max — $20/month or $200/year</h2>
    <p>Everything in Premium, writing-style memory, and 25x auto complete and Agent.</p>
    <h2>Questions</h2>
    <p>Free keeps the editor, Chrome extension, form tools, and AI writing report. Auto complete and Agent are limited each month.</p>
    <p>Yearly billing charges 10 months for 12 months of access.</p>
    <p>Source citer and Research bot are still in development.</p>
    <nav>
      <a href="/">Home</a>
      <a href="/organizations">Organizations</a>
      <a href="/privacy">Privacy</a>
    </nav>
  `.trim(),
}

export const ORGANIZATIONS_PAGE: PublicPageSeo = {
  id: 'organizations',
  path: '/organizations',
  title: 'Padder for schools and teams',
  description:
    'Padder for Schools is $1.99 per student per year, with classroom AI controls, AI reports, watermark checks, and higher limits. Enterprise plans are custom.',
  noscriptHtml: `
    <h1>Padder for schools and teams</h1>
    <p>Classroom controls, AI reports, and higher limits for organizations.</p>
    <h2>Schools — $1.99 per student per year</h2>
    <p>Writing tools for students and teachers, writing-style memory, Source citer and Research bot when they ship, org rules for AI use, class AI reports, and watermark checks. Billed yearly by student seat.</p>
    <h2>Enterprise — custom</h2>
    <p>Higher AI limits for a team, admin controls, and help setting up seats and billing. Contact ${CONTACT_EMAIL}.</p>
    <nav>
      <a href="/">Home</a>
      <a href="/pricing">Personal pricing</a>
      <a href="/privacy">Privacy</a>
      <a href="/schools/setup">Set up a school</a>
    </nav>
  `.trim(),
}

export const PRIVACY_PAGE: PublicPageSeo = {
  id: 'privacy',
  path: '/privacy',
  title: 'Privacy Policy · Padder',
  description:
    'How Padder collects, uses, stores, and shares information for the website, Chrome extension, and school accounts.',
  noscriptHtml: `
    <h1>Privacy Policy</h1>
    <p>Last updated: December 19, 2026</p>
    <p>This policy explains how Padder collects, uses, stores, and shares information when you use https://www.padder.ai, the Padder Chrome extension, and related school or team features.</p>
    <p>Contact: ${CONTACT_EMAIL}. Chrome Web Store publisher: neopplyhq@gmail.com.</p>
    <h2>Information we collect</h2>
    <p>Padder collects personally identifiable information such as name, email, phone, address, and form answers. The editor can be used to draft emails too.</p>
    <p>Padder collects website content such as form questions, field text, copied text, and documents you write. It collects web history such as the current tab URL and the URL of a page you copy from. It collects user activity such as copying text, filling a field, or using the on-page editor.</p>
    <h2>How we use and share information</h2>
    <p>We use information to provide the editor, extension, autofill, document sync, AI features, and school reports. We do not sell personal information. We do not use extension data for personalized advertising, credit decisions, or lending.</p>
    <p>We share information with Supabase, Google, OpenAI, Groq, and Vercel as needed to run Padder, and with school admins or people you share documents with.</p>
    <h2>Chrome Web Store Limited Use</h2>
    <p>Padder’s use of information received from the Chrome extension complies with the Chrome Web Store User Data Policy, including the Limited Use requirements.</p>
    <h2>Your choices</h2>
    <p>You can delete documents, clear saved details, clear copy history, disable Padder on a site, or email ${CONTACT_EMAIL} to request access or deletion.</p>
    <nav>
      <a href="/">Home</a>
      <a href="/pricing">Pricing</a>
      <a href="/organizations">Organizations</a>
    </nav>
  `.trim(),
}

export const SUPPORT_PAGE: PublicPageSeo = {
  id: 'support',
  path: '/support',
  title: 'Support · Padder',
  description: 'Contact Padder support at padder@neopply.com.',
  noscriptHtml: `
    <h1>Support</h1>
    <p>Questions, bugs, or account issues? Email <a href="mailto:padder@neopply.com">padder@neopply.com</a>.</p>
    <p><a href="https://www.neopply.com/programs/401b2bf0-6741-4905-aeaa-14e59b69c09f/apply">Open the Padder support form</a>.</p>
  `.trim(),
}

export const PUBLIC_PAGES: Record<PublicPageId, PublicPageSeo> = {
  home: HOME_PAGE,
  pricing: PRICING_PAGE,
  organizations: ORGANIZATIONS_PAGE,
  privacy: PRIVACY_PAGE,
  support: SUPPORT_PAGE,
}

export const INDEXABLE_PATHS = [
  '/',
  '/pricing',
  '/organizations',
  '/privacy',
  '/support',
] as const

export function absoluteUrl(path: string): string {
  if (path.startsWith('http://') || path.startsWith('https://')) return path
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `${SITE_ORIGIN}${normalized === '/' ? '/' : normalized}`
}

export function ogImageUrl(): string {
  return absoluteUrl(OG_IMAGE_PATH)
}

function organizationNode() {
  return {
    '@type': 'Organization',
    '@id': `${SITE_ORIGIN}/#organization`,
    name: SITE_NAME,
    url: `${SITE_ORIGIN}/`,
    logo: absoluteUrl('/logo.png'),
    email: CONTACT_EMAIL,
    slogan: SITE_TAGLINE,
  }
}

function websiteNode() {
  return {
    '@type': 'WebSite',
    '@id': `${SITE_ORIGIN}/#website`,
    url: `${SITE_ORIGIN}/`,
    name: SITE_NAME,
    description: HOME_PAGE.description,
    publisher: { '@id': `${SITE_ORIGIN}/#organization` },
    inLanguage: 'en',
  }
}

function softwareNode() {
  return {
    '@type': 'SoftwareApplication',
    '@id': `${SITE_ORIGIN}/#app`,
    name: SITE_NAME,
    url: `${SITE_ORIGIN}/`,
    applicationCategory: 'ProductivityApplication',
    operatingSystem: 'Web, Chrome',
    description: HOME_PAGE.description,
    image: ogImageUrl(),
    publisher: { '@id': `${SITE_ORIGIN}/#organization` },
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: 'USD',
      lowPrice: '0',
      highPrice: '20',
      offerCount: 4,
      offers: [
        { '@type': 'Offer', name: 'Free', price: '0', priceCurrency: 'USD' },
        { '@type': 'Offer', name: 'Plus', price: '4', priceCurrency: 'USD' },
        { '@type': 'Offer', name: 'Premium', price: '8', priceCurrency: 'USD' },
        { '@type': 'Offer', name: 'Max', price: '20', priceCurrency: 'USD' },
      ],
    },
  }
}

function breadcrumb(path: string, name: string) {
  const items = [
    {
      '@type': 'ListItem',
      position: 1,
      name: 'Home',
      item: `${SITE_ORIGIN}/`,
    },
  ]
  if (path !== '/') {
    items.push({
      '@type': 'ListItem',
      position: 2,
      name,
      item: absoluteUrl(path),
    })
  }
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items,
  }
}

function pricingFaq() {
  return {
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: 'Can I stay on Free?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Yes. Free keeps the editor, Chrome extension, form tools, and AI writing report. Auto complete and Agent are limited each month.',
        },
      },
      {
        '@type': 'Question',
        name: 'Is yearly cheaper?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Yes. Yearly billing charges 10 months for 12 months of access, so Plus is $40, Premium is $80, and Max is $200 per year.',
        },
      },
      {
        '@type': 'Question',
        name: 'What does each paid plan add?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Plus adds Source citer. Premium adds Research bot. Max adds writing-style memory, so suggestions follow your voice. Each paid plan also includes more monthly AI than the plan below it.',
        },
      },
      {
        '@type': 'Question',
        name: 'When do Source citer and Research bot ship?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Both tools are still in development. Plus includes Source citer when it ships. Premium includes Research bot when it ships.',
        },
      },
      {
        '@type': 'Question',
        name: 'Need Padder for a school or company?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Organization plans live on a separate page at https://www.padder.ai/organizations.',
        },
      },
    ],
  }
}

export function jsonLdForPublicPage(id: PublicPageId): Record<string, unknown> {
  const page = PUBLIC_PAGES[id]
  const graph: Record<string, unknown>[] = [
    organizationNode(),
    websiteNode(),
    softwareNode(),
    {
      '@type': 'WebPage',
      '@id': `${absoluteUrl(page.path)}#webpage`,
      url: absoluteUrl(page.path),
      name: page.title,
      description: page.description,
      isPartOf: { '@id': `${SITE_ORIGIN}/#website` },
      about: { '@id': `${SITE_ORIGIN}/#app` },
      inLanguage: 'en',
    },
    breadcrumb(page.path, page.title),
  ]
  if (id === 'pricing') graph.push(pricingFaq())
  if (id === 'organizations') {
    graph.push({
      '@type': 'Offer',
      name: 'Padder for Schools',
      price: '1.99',
      priceCurrency: 'USD',
      description: 'Per student, billed yearly.',
      url: absoluteUrl('/organizations'),
    })
  }
  return {
    '@context': 'https://schema.org',
    '@graph': graph,
  }
}

function isPrivatePath(pathname: string): boolean {
  return PRIVATE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix),
  )
}

function publicPageId(pathname: string): PublicPageId | null {
  if (pathname === '/') return 'home'
  if (pathname === '/pricing') return 'pricing'
  if (pathname === '/organizations') return 'organizations'
  if (pathname === '/privacy') return 'privacy'
  if (pathname === '/support') return 'support'
  return null
}

function homeTitleForProduct(search: string): string {
  const product = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).get(
    'product',
  )
  if (product === 'editor' || product === 'document') {
    return 'Document editor · Padder'
  }
  if (product === 'schools' || product === 'school' || product === 'ed') {
    return 'Padder for Schools'
  }
  if (product === 'extension') {
    return 'Padder Chrome extension'
  }
  return HOME_PAGE.title
}

export function resolveSeo(
  pathname: string,
  search = '',
  options?: { adminHost?: boolean },
): SeoDocument {
  const path = pathname || '/'
  if (options?.adminHost) {
    return {
      title: 'Padder admin',
      description: 'Padder administration.',
      path,
      canonicalPath: path,
      robots: 'noindex, nofollow',
      indexable: false,
      manageTitle: true,
      jsonLd: null,
      noscriptHtml: '',
    }
  }

  const publicId = publicPageId(path)
  if (publicId) {
    const page = PUBLIC_PAGES[publicId]
    const title = publicId === 'home' ? homeTitleForProduct(search) : page.title
    return {
      title,
      description: page.description,
      path,
      canonicalPath: page.path,
      robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
      indexable: true,
      manageTitle: true,
      jsonLd: jsonLdForPublicPage(publicId),
      noscriptHtml: page.noscriptHtml,
    }
  }

  const privatePage = isPrivatePath(path)
  return {
    title: SITE_NAME,
    description: HOME_PAGE.description,
    path,
    canonicalPath: path,
    robots: 'noindex, nofollow',
    indexable: false,
    manageTitle: !path.startsWith('/document/'),
    jsonLd: null,
    noscriptHtml: privatePage ? '' : HOME_PAGE.noscriptHtml,
  }
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}
