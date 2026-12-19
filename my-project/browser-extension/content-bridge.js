const REQUEST = 'doc-editor-paste-source:request'
const RESPONSE = 'doc-editor-paste-source:response'
const DOM_REQUEST = 'doc-editor-paste-source:dom-request'
const AUTH_SESSION = 'doc-editor-auth:session'
const AUTH_CLEAR = 'doc-editor-auth:clear'
/** Shared with the web app (pasteCapture.ts) — same-origin sessionStorage. */
const SESSION_KEY = 'doc-editor-pending-paste-url'
const MIN_COPY_AT_KEY = 'doc-editor-min-copy-at'
const DEFAULT_MAX_AGE_MS = 600_000

function isDocumentEditorPage() {
  return /\/document\/[0-9a-f-]{8,}/i.test(location.pathname)
}

function isJocumentAppOrigin() {
  // Accept any page that posts auth — bridge only stores when message shape is valid.
  return true
}

function markExtensionPresent() {
  try {
    document.documentElement.setAttribute('data-doc-editor-paste-source-ext', '1')
    document.documentElement.setAttribute('data-jocument-ext', '1')
  } catch {
    /* ignore */
  }
}

function editorExcludeHosts() {
  const hosts = [location.hostname]
  try {
    const site = localStorage.getItem('doc-editor-paste-source:exclude-hosts')
    if (site) {
      const parsed = JSON.parse(site)
      if (Array.isArray(parsed)) {
        for (const h of parsed) {
          if (typeof h === 'string' && h.trim()) hosts.push(h.trim())
        }
      }
    }
  } catch {
    /* ignore */
  }
  return [...new Set(hosts)]
}

const LAST_URL_KEY = 'doc-editor-last-external-source-url'

function stashUrlForPage(url, extra = {}) {
  if (!url) return
  const copiedAt =
    typeof extra.copiedAt === 'number' && extra.copiedAt > 0 ? extra.copiedAt : Date.now()
  const at = Date.now()
  const payload = JSON.stringify({ url, at, copiedAt, ...extra })
  try {
    sessionStorage.setItem(SESSION_KEY, payload)
    localStorage.setItem(LAST_URL_KEY, JSON.stringify({ url, at, copiedAt }))
  } catch {
    /* ignore */
  }
}

function readMinCopiedAt() {
  try {
    const v = sessionStorage.getItem(MIN_COPY_AT_KEY)
    const n = v ? Number(v) : 0
    return Number.isFinite(n) ? n : 0
  } catch {
    return 0
  }
}

function queryLatestCopy(maxAgeMs, onResult) {
  chrome.runtime.sendMessage(
    {
      type: 'GET_LATEST_COPY',
      maxAgeMs,
      minCopiedAt: readMinCopiedAt(),
      excludeUrl: location.href,
      excludeHosts: editorExcludeHosts(),
    },
    (resp) => {
      if (chrome.runtime.lastError) {
        onResult(null, chrome.runtime.lastError.message, 0)
        return
      }
      onResult(resp, null, resp?.entryCount ?? 0)
    },
  )
}

function replyToPage(id, payload) {
  const body = { type: RESPONSE, id, ...payload }
  window.postMessage(body, location.origin)
  document.dispatchEvent(new CustomEvent(RESPONSE, { detail: body }))
}

function handleQuery(detail) {
  if (!detail || typeof detail.id !== 'string') return

  const maxAgeMs =
    typeof detail.maxAgeMs === 'number' && detail.maxAgeMs > 0
      ? detail.maxAgeMs
      : DEFAULT_MAX_AGE_MS
  const minCopiedAt =
    typeof detail.minCopiedAt === 'number' && detail.minCopiedAt > 0
      ? detail.minCopiedAt
      : readMinCopiedAt()

  chrome.runtime.sendMessage(
    {
      type: 'GET_LATEST_COPY',
      maxAgeMs,
      minCopiedAt,
      excludeUrl: location.href,
      excludeHosts: editorExcludeHosts(),
    },
    (resp) => {
      const error = chrome.runtime.lastError?.message
      const entryCount = resp?.entryCount ?? 0
      if (error) {
        replyToPage(detail.id, {
          url: null,
          bridge: true,
          error,
          entryCount: 0,
        })
        return
      }
      const url = resp?.url ?? null
      if (url) stashUrlForPage(url, { title: resp.title, hostname: resp.hostname })
      replyToPage(detail.id, {
        url,
        title: resp?.title ?? null,
        hostname: resp?.hostname ?? null,
        copiedAt: resp?.copiedAt ?? null,
        bridge: true,
        error: null,
        entryCount,
      })
    },
  )
}

function onPageQuery(ev) {
  if (ev.origin && ev.origin !== location.origin) return

  const data = ev.data
  if (!data || typeof data !== 'object') return

  if (data.type === AUTH_SESSION) {
    if (!isJocumentAppOrigin()) return
    chrome.runtime.sendMessage(
      {
        type: 'STORE_JOCUMENT_SESSION',
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresAt: data.expiresAt,
        supabaseUrl: data.supabaseUrl,
        anonKey: data.anonKey,
        appOrigin: data.appOrigin || location.origin,
        email: data.email,
        displayName: data.displayName,
        userId: data.userId,
        subscriptionTier: data.subscriptionTier ?? null,
        featurePermissions: data.featurePermissions ?? null,
      },
      () => {
        void chrome.runtime.lastError
      },
    )
    return
  }

  if (data.type === AUTH_CLEAR) {
    chrome.runtime.sendMessage({ type: 'CLEAR_JOCUMENT_SESSION' }, () => {
      void chrome.runtime.lastError
    })
    return
  }

  if (data.type === 'padder-settings:request' && typeof data.id === 'string') {
    const requestId = data.id
    const action = typeof data.action === 'string' ? data.action : ''
    const payload =
      data.payload && typeof data.payload === 'object' ? data.payload : {}
    const allowed = new Set([
      'LIST_COPY_HISTORY',
      'CLEAR_COPY_HISTORY',
      'GET_APPLICANT_PROFILE',
      'SET_ANSWER_TRACKING',
      'CLEAR_APPLICANT_PROFILE',
      'CLEAR_APPLICANT_HISTORY',
      'FORGET_APPLICANT_HISTORY',
      'GET_SITE_ENABLED',
      'SET_SITE_ENABLED',
      'GET_JOCUMENT_SESSION',
    ])
    if (!allowed.has(action)) {
      window.postMessage(
        {
          type: 'padder-settings:response',
          id: requestId,
          ok: false,
          error: 'unknown action',
        },
        location.origin,
      )
      return
    }
    chrome.runtime.sendMessage({ type: action, ...payload }, (resp) => {
      const error = chrome.runtime.lastError?.message
      window.postMessage(
        {
          type: 'padder-settings:response',
          id: requestId,
          ok: !error && resp?.ok !== false,
          error: error || resp?.error || null,
          result: resp ?? null,
        },
        location.origin,
      )
    })
    return
  }

  if (!isDocumentEditorPage()) return

  if (data.type === 'jocument-form-sources:request' && typeof data.id === 'string') {
    const requestId = data.id
    const documentId = typeof data.documentId === 'string' ? data.documentId : ''
    chrome.runtime.sendMessage(
      { type: 'LIST_FORM_SOURCE_PAGES', documentId },
      (resp) => {
        void chrome.runtime.lastError
        window.postMessage(
          {
            type: 'jocument-form-sources:response',
            id: requestId,
            pages: Array.isArray(resp?.pages) ? resp.pages : [],
          },
          location.origin,
        )
      },
    )
    return
  }

  if (data.type !== REQUEST || typeof data.id !== 'string') return
  handleQuery(data)
}

function onDomQuery(ev) {
  if (!isDocumentEditorPage()) return
  const detail = ev.detail
  if (!detail || detail.type !== REQUEST) return
  handleQuery(detail)
}

function stashLatestFromBuffer(copies) {
  if (!Array.isArray(copies) || copies.length === 0) return
  const latest = copies[0]
  if (!latest?.url || typeof latest.url !== 'string') return
  if (latest.url === location.href) return
  stashUrlForPage(latest.url, {
    title: latest.title,
    hostname: latest.hostname,
    copiedAt: latest.copiedAt,
  })
}

if (true) {
  markExtensionPresent()
  chrome.storage.local.get('pasteSourceCopies').then((data) => {
    if (isDocumentEditorPage()) stashLatestFromBuffer(data.pasteSourceCopies)
  })
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.pasteSourceCopies) return
    if (isDocumentEditorPage()) stashLatestFromBuffer(changes.pasteSourceCopies.newValue)
  })
}

window.addEventListener('message', onPageQuery)
document.addEventListener(DOM_REQUEST, onDomQuery)
