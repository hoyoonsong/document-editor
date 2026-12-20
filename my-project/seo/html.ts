import {
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  PUBLIC_PAGES,
  SITE_NAME,
  absoluteUrl,
  escapeHtml,
  jsonLdForPublicPage,
  ogImageUrl,
  type PublicPageId,
} from './site'

const HEAD_START = '<!--padder-seo-head-->'
const HEAD_END = '<!--/padder-seo-head-->'
const BODY_START = '<!--padder-seo-body-->'
const BODY_END = '<!--/padder-seo-body-->'

function renderHead(id: PublicPageId): string {
  const page = PUBLIC_PAGES[id]
  const url = absoluteUrl(page.path)
  const image = ogImageUrl()
  const json = JSON.stringify(jsonLdForPublicPage(id))
  return [
    `<title>${escapeHtml(page.title)}</title>`,
    `<meta name="description" content="${escapeHtml(page.description)}" />`,
    `<meta name="application-name" content="${SITE_NAME}" />`,
    `<meta name="author" content="${SITE_NAME}" />`,
    `<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />`,
    `<meta name="googlebot" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />`,
    `<meta name="theme-color" content="#0050f8" />`,
    `<link rel="canonical" href="${url}" />`,
    `<link rel="alternate" hreflang="en" href="${url}" />`,
    `<link rel="alternate" hreflang="x-default" href="${url}" />`,
    `<link rel="alternate" type="text/plain" href="${absoluteUrl('/llms.txt')}" title="LLM site summary" />`,
    `<link rel="sitemap" type="application/xml" href="${absoluteUrl('/sitemap.xml')}" />`,
    `<link rel="manifest" href="/site.webmanifest" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:locale" content="en_US" />`,
    `<meta property="og:title" content="${escapeHtml(page.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(page.description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta property="og:image:width" content="${OG_IMAGE_WIDTH}" />`,
    `<meta property="og:image:height" content="${OG_IMAGE_HEIGHT}" />`,
    `<meta property="og:image:alt" content="${escapeHtml(page.title)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(page.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(page.description)}" />`,
    `<meta name="twitter:image" content="${image}" />`,
    `<meta name="twitter:image:alt" content="${SITE_NAME}" />`,
    `<script type="application/ld+json" id="seo-jsonld">${json}</script>`,
  ].join('\n    ')
}

function renderBody(id: PublicPageId): string {
  const page = PUBLIC_PAGES[id]
  return `<noscript id="seo-noscript">\n      ${page.noscriptHtml}\n    </noscript>`
}

function stripBlock(html: string, start: string, end: string): string {
  const pattern = new RegExp(
    `${start.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${end.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n?`,
    'g',
  )
  return html.replace(pattern, '')
}

export function applySeoHtml(html: string, id: PublicPageId): string {
  let next = stripBlock(html, HEAD_START, HEAD_END)
  next = stripBlock(next, BODY_START, BODY_END)
  next = next.replace(/<title>[\s\S]*?<\/title>\s*/g, '')
  const head = `${HEAD_START}\n    ${renderHead(id)}\n    ${HEAD_END}\n  `
  const body = `    ${BODY_START}\n    ${renderBody(id)}\n    ${BODY_END}\n  `
  if (!next.includes('</head>') || !next.includes('</body>')) {
    throw new Error('SEO HTML injection requires </head> and </body>')
  }
  next = next.replace('</head>', `${head}</head>`)
  next = next.replace('<div id="root"></div>', `<div id="root"></div>\n${body}`)
  return next
}
