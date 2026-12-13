/**
 * Tab names for a form page.
 * One rule for every site: the page heading, then the document title with the
 * site name removed, then a word in the URL. Ids in the URL are never names.
 */
function siteToken(hostname) {
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/^www\./, '')
  const skip = new Set(['com', 'org', 'edu', 'net', 'io', 'co', 'gov', 'ac', 'www'])
  const parts = host.split('.').filter((part) => part && !skip.has(part))
  parts.sort((a, b) => b.length - a.length)
  return parts[0] || ''
}

function lettersOnly(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

function matchesSite(name, hostname) {
  const site = lettersOnly(siteToken(hostname))
  const text = lettersOnly(name)
  if (!site || !text) return false
  return text === site
}

/** Drop a trailing " | Site" or " - Site" when that piece is the website. */
function cleanPageTitle(pageTitle, hostname) {
  const text = String(pageTitle || '')
    .replace(/\s+/g, ' ')
    .trim()
  const bits = text.split(/\s+[|–—-]\s+/)
  if (bits.length < 2) return text
  const tail = bits[bits.length - 1]
  const head = bits.slice(0, -1).join(' ').trim()
  if (!head) return text
  if (hostname && matchesSite(tail, hostname)) return head
  if (tail.split(/\s+/).length <= 4 && head.split(/\s+/).length >= tail.split(/\s+/).length) {
    return head
  }
  return text
}

/** Digits, hashes, and survey tokens. "apply" and "viewform" are words. */
function isIdSegment(seg) {
  const s = String(seg || '')
  if (!s) return true
  if (/^\d+$/.test(s)) return true
  return s.length >= 8 && /^[A-Za-z0-9_-]+$/.test(s) && /\d/.test(s)
}

function usableName(name, hostname) {
  const text = cleanPageTitle(name, hostname)
  if (!text || text.length < 2) return ''
  if (/^\d+$/.test(text)) return ''
  if (matchesSite(text, hostname)) return ''
  return text
}

function pathWord(path) {
  const parts = String(path || '/')
    .split('/')
    .filter(Boolean)
  for (let i = parts.length - 1; i >= 0; i--) {
    const seg = parts[i]
    if (!seg || isIdSegment(seg)) continue
    let pretty = seg
    try {
      pretty = decodeURIComponent(seg)
    } catch {
      pretty = seg
    }
    pretty = pretty.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    if (pretty) return pretty.slice(0, 120)
  }
  return ''
}

/**
 * heading: the page's h1.
 * documentTitle / path: fallbacks when the page has no heading.
 */
function pickFormName(opts) {
  const o = opts || {}
  const hostname = o.hostname || ''
  const heading = usableName(o.heading, hostname)
  const doc = usableName(o.documentTitle, hostname)
  if (heading) return heading.slice(0, 120)
  if (doc) return doc.slice(0, 120)
  return pathWord(o.path) || 'Page'
}

function formPageTabLabel(pageTitle, pagePath, hostname) {
  return pickFormName({
    documentTitle: pageTitle,
    hostname: hostname || '',
    path: pagePath || '/',
  })
}

/** Keep a model-written tab name short, and drop answers that are not names. */
function sanitizeFormTabTitle(raw) {
  let t = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
  t = t.replace(/^["'`]+|["'`]+$/g, '')
  t = t.replace(/^(title|tab|name):\s*/i, '').trim()
  t = t.replace(/[.]+$/, '').trim()
  if (t.length > 80) {
    const cut = t.slice(0, 80)
    const sp = cut.lastIndexOf(' ')
    t = (sp > 20 ? cut.slice(0, sp) : cut).trim()
  }
  if (t.length < 2) return ''
  if (/^\d+$/.test(t)) return ''
  if (/^(div|span|textarea|page|untitled|form)$/i.test(t)) return ''
  return t
}
