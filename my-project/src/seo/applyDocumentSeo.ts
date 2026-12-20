import {
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  SITE_NAME,
  absoluteUrl,
  ogImageUrl,
  type SeoDocument,
} from '../../seo/site'

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  const selector = `meta[${attr}="${key}"]`
  let el = document.head.querySelector(selector)
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attr, key)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}

function upsertLink(rel: string, href: string, extra?: Record<string, string>) {
  const extras = extra
    ? Object.entries(extra)
        .map(([key, value]) => `[${key}="${value}"]`)
        .join('')
    : ''
  const selector = `link[rel="${rel}"]${extras}`
  let el = document.head.querySelector(selector)
  if (!el) {
    el = document.createElement('link')
    el.setAttribute('rel', rel)
    if (extra) {
      for (const [key, value] of Object.entries(extra)) {
        el.setAttribute(key, value)
      }
    }
    document.head.appendChild(el)
  }
  el.setAttribute('href', href)
}

function upsertJsonLd(data: Record<string, unknown> | null) {
  const existing = document.getElementById('seo-jsonld')
  if (!data) {
    existing?.remove()
    return
  }
  const script =
    existing instanceof HTMLScriptElement
      ? existing
      : document.createElement('script')
  script.id = 'seo-jsonld'
  script.type = 'application/ld+json'
  script.textContent = JSON.stringify(data)
  if (!existing) document.head.appendChild(script)
}

export function applyDocumentSeo(seo: SeoDocument) {
  if (seo.manageTitle) document.title = seo.title

  upsertMeta('name', 'description', seo.description)
  upsertMeta('name', 'robots', seo.robots)
  upsertMeta('name', 'googlebot', seo.robots)
  upsertMeta('property', 'og:title', seo.title)
  upsertMeta('property', 'og:description', seo.description)
  upsertMeta('property', 'og:type', 'website')
  upsertMeta('property', 'og:site_name', SITE_NAME)
  upsertMeta('name', 'twitter:title', seo.title)
  upsertMeta('name', 'twitter:description', seo.description)
  upsertMeta('name', 'twitter:card', 'summary_large_image')

  const image = ogImageUrl()
  upsertMeta('property', 'og:image', image)
  upsertMeta('property', 'og:image:width', String(OG_IMAGE_WIDTH))
  upsertMeta('property', 'og:image:height', String(OG_IMAGE_HEIGHT))
  upsertMeta('name', 'twitter:image', image)

  if (seo.indexable) {
    const url = absoluteUrl(seo.canonicalPath)
    upsertLink('canonical', url)
    upsertMeta('property', 'og:url', url)
    upsertLink('alternate', url, { hreflang: 'en' })
  } else {
    document.head.querySelector('link[rel="canonical"]')?.remove()
    document.head
      .querySelector('meta[property="og:url"]')
      ?.setAttribute('content', absoluteUrl('/'))
  }

  upsertJsonLd(seo.jsonLd)
}
