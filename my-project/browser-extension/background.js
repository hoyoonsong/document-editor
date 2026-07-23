/** @typedef {{ url: string, title: string, hostname: string, copiedAt: number, tabId?: number }} CopyEntry */

const STORAGE_KEY = 'pasteSourceCopies'
const SESSION_LATEST_KEY = 'pasteSourceLatest'
const JOCUMENT_SESSION_KEY = 'jocumentSession'
const FORM_DOC_MAP_KEY = 'jocumentFormDocMap'
const PREFERRED_APP_ORIGIN_KEY = 'preferredAppOrigin'
const MAX_ENTRIES = 40
const VERSION = '0.3.11'
const LOCAL_APP_PORTS = [5176, 5175, 5173, 5174, 3000]

const COPY_SCRIPT_IDS = ['ps-copy-main', 'ps-copy-iso']

/** @type {CopyEntry[]} */
let entries = []
let loadPromise = null

/** Dedupe RECORD_COPY per tab within this window (ms). */
const recentByTab = new Map()

async function loadEntries() {
  try {
    const data = await chrome.storage.local.get(STORAGE_KEY)
    const list = data[STORAGE_KEY]
    entries = Array.isArray(list) ? list.filter(isValidEntry) : []
  } catch {
    entries = []
  }
}

function ensureLoaded() {
  if (!loadPromise) loadPromise = loadEntries()
  return loadPromise
}

function isValidEntry(e) {
  return (
    e &&
    typeof e.url === 'string' &&
    typeof e.copiedAt === 'number' &&
    Number.isFinite(e.copiedAt)
  )
}

function isEditorDocumentUrl(url) {
  try {
    return /\/document\/[0-9a-f-]{8,}/i.test(new URL(url).pathname)
  } catch {
    return false
  }
}

async function persistEntries() {
  await chrome.storage.local.set({ [STORAGE_KEY]: entries.slice(0, MAX_ENTRIES) })
  if (entries.length > 0) {
    await chrome.storage.session.set({ [SESSION_LATEST_KEY]: entries[0] })
  }
}

function normalizeUrl(url) {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.href
  } catch {
    return null
  }
}

function hostnameFromUrl(url) {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

function findLatestCopy(msg) {
  const maxAgeMs =
    typeof msg.maxAgeMs === 'number' && msg.maxAgeMs > 0 ? msg.maxAgeMs : 120_000
  const cutoff = Date.now() - maxAgeMs
  const minCopiedAt =
    typeof msg.minCopiedAt === 'number' && msg.minCopiedAt > 0 ? msg.minCopiedAt : 0
  const excludeHosts = Array.isArray(msg.excludeHosts)
    ? msg.excludeHosts.filter((h) => typeof h === 'string')
    : []
  const excludeUrl =
    typeof msg.excludeUrl === 'string' ? normalizeUrl(msg.excludeUrl) : null

  return entries.find((e) => {
    if (e.copiedAt < cutoff) return false
    if (e.copiedAt < minCopiedAt) return false
    if (excludeUrl && e.url === excludeUrl) return false
    if (excludeHosts.length > 0) {
      try {
        const host = new URL(e.url).hostname
        if (excludeHosts.some((h) => host === h || host.endsWith(`.${h}`))) {
          return false
        }
      } catch {
        return false
      }
    }
    return true
  })
}

async function registerCopyContentScripts() {
  if (!chrome.scripting?.registerContentScripts) return
  try {
    await chrome.scripting.unregisterContentScripts({ ids: COPY_SCRIPT_IDS })
  } catch {
    /* first install */
  }
  try {
    await chrome.scripting.registerContentScripts([
      {
        id: COPY_SCRIPT_IDS[0],
        js: ['content-copy-main.js'],
        matches: ['http://*/*', 'https://*/*'],
        runAt: 'document_start',
        world: 'MAIN',
        allFrames: true,
        persistAcrossSessions: true,
      },
      {
        id: COPY_SCRIPT_IDS[1],
        js: ['content-copy.js'],
        matches: ['http://*/*', 'https://*/*'],
        runAt: 'document_start',
        allFrames: true,
        persistAcrossSessions: true,
      },
    ])
  } catch (err) {
    console.warn('[paste-source] registerContentScripts failed', err)
  }
}

/** Inject copy listeners when manifest / dynamic scripts are missing (old tabs). */
async function injectCopyScripts(tabId) {
  if (!chrome.scripting?.executeScript || !tabId) return false
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content-copy-main.js'],
      world: 'MAIN',
    })
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content-copy.js'],
    })
    return true
  } catch {
    return false
  }
}

async function pingCopyScript(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'PING_COPY_SCRIPT' })
    return res?.ok === true
  } catch {
    return false
  }
}

async function pingFormCopilot(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'PING_FORM_COPILOT' })
    return res?.ok === true
  } catch {
    return false
  }
}

async function injectFormCopilot(tabId) {
  if (!chrome.scripting?.executeScript || !tabId) return false
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content-form-copilot.js'],
    })
    return true
  } catch {
    return false
  }
}

async function ensureScriptsInTab(tabId) {
  if (!tabId) return
  const tab = await chrome.tabs.get(tabId).catch(() => null)
  if (!tab?.url?.match(/^https?:\/\//)) return
  if (!(await pingCopyScript(tabId))) {
    await injectCopyScripts(tabId)
  }
  if (!(await pingFormCopilot(tabId))) {
    await injectFormCopilot(tabId)
  }
}

async function warmInjectOpenTabs() {
  const tabs = await chrome.tabs.query({})
  for (const tab of tabs) {
    if (!tab.id || !tab.url?.match(/^https?:\/\//)) continue
    await ensureScriptsInTab(tab.id)
  }
}

async function recordCopyEntry(msg, sender) {
  await ensureLoaded()

  const tabId = sender.tab?.id
  const tabUrl = sender.tab?.url
  const url = normalizeUrl(msg.url) || normalizeUrl(tabUrl)
  if (!url) {
    return { ok: false, error: 'invalid url' }
  }
  if (isEditorDocumentUrl(url)) {
    return { ok: false, error: 'editor tab' }
  }

  const copiedAt = typeof msg.copiedAt === 'number' ? msg.copiedAt : Date.now()
  const dedupeKey = tabId ?? url
  const prev = recentByTab.get(dedupeKey)
  if (prev && prev.url === url && copiedAt - prev.at < 80) {
    return { ok: true, entryCount: entries.length, deduped: true }
  }
  recentByTab.set(dedupeKey, { url, at: copiedAt })

  const entry = {
    url,
    title:
      (typeof msg.title === 'string' && msg.title) ||
      sender.tab?.title ||
      '',
    hostname:
      (typeof msg.hostname === 'string' && msg.hostname) ||
      hostnameFromUrl(url),
    copiedAt,
    tabId,
  }
  entry.title = entry.title.slice(0, 500)

  entries = [
    entry,
    ...entries.filter((e) => e.url !== url || e.copiedAt !== entry.copiedAt),
  ]
  if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES

  await persistEntries()
  await chrome.storage.local.set({
    lastRecordOk: {
      at: Date.now(),
      entryCount: entries.length,
      url,
      trigger: msg.trigger || 'copy',
    },
  })
  return { ok: true, entryCount: entries.length }
}

chrome.runtime.onStartup.addListener(() => {
  loadPromise = loadEntries()
})
chrome.runtime.onInstalled.addListener(() => {
  loadPromise = loadEntries()
  void (async () => {
    await registerCopyContentScripts()
    await warmInjectOpenTabs()
  })()
})
loadPromise = loadEntries()

chrome.tabs.onActivated.addListener(({ tabId }) => {
  void ensureScriptsInTab(tabId)
})

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url?.match(/^https?:\/\//)) {
    void ensureScriptsInTab(tabId)
  }
})

chrome.alarms?.create?.('ensure-copy-scripts', { periodInMinutes: 2 })
chrome.alarms?.onAlarm?.addListener((alarm) => {
  if (alarm.name !== 'ensure-copy-scripts') return
  void warmInjectOpenTabs()
})

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'RECORD_COPY') {
    void (async () => {
      try {
        const result = await recordCopyEntry(msg, sender)
        sendResponse(result)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        await chrome.storage.local.set({ lastRecordError: { at: Date.now(), message } })
        sendResponse({ ok: false, error: message })
      }
    })()
    return true
  }

  if (msg?.type === 'ENSURE_COPY_SCRIPTS') {
    void (async () => {
      const tabId = sender.tab?.id ?? msg.tabId
      if (tabId) await ensureScriptsInTab(tabId)
      sendResponse({ ok: true })
    })()
    return true
  }

  if (msg?.type === 'GET_LATEST_COPY') {
    void (async () => {
      await ensureLoaded()
      let hit = findLatestCopy(msg)
      if (!hit) {
        try {
          const session = await chrome.storage.session.get(SESSION_LATEST_KEY)
          const latest = session[SESSION_LATEST_KEY]
          if (isValidEntry(latest)) {
            const saved = entries
            entries = [latest, ...saved]
            hit = findLatestCopy(msg)
            entries = saved
          }
        } catch {
          /* ignore */
        }
      }
      sendResponse({
        url: hit?.url ?? null,
        title: hit?.title ?? null,
        hostname: hit?.hostname ?? null,
        copiedAt: hit?.copiedAt ?? null,
        entryCount: entries.length,
      })
    })()
    return true
  }

  if (msg?.type === 'PING') {
    void (async () => {
      await ensureLoaded()
      sendResponse({ ok: true, version: VERSION, entryCount: entries.length })
    })()
    return true
  }

  if (msg?.type === 'STORE_JOCUMENT_SESSION') {
    void (async () => {
      try {
        const session = normalizeJocumentSession(msg)
        if (!session) {
          sendResponse({ ok: false, error: 'invalid session' })
          return
        }
        await chrome.storage.local.set({ [JOCUMENT_SESSION_KEY]: session })
        sendResponse({ ok: true })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'CLEAR_JOCUMENT_SESSION') {
    void (async () => {
      await chrome.storage.local.remove(JOCUMENT_SESSION_KEY)
      sendResponse({ ok: true })
    })()
    return true
  }

  if (msg?.type === 'GET_JOCUMENT_SESSION') {
    void (async () => {
      const session = await getJocumentSession()
      const appOrigin = await resolveAppOrigin(session)
      sendResponse({
        ok: true,
        signedIn: Boolean(session?.accessToken),
        email: session?.email ?? null,
        appOrigin,
        expiresAt: session?.expiresAt ?? null,
      })
    })()
    return true
  }

  if (msg?.type === 'OPEN_TAB') {
    void (async () => {
      try {
        const url = typeof msg.url === 'string' ? msg.url.trim() : ''
        if (!url || !/^https?:\/\//i.test(url)) {
          sendResponse({ ok: false, error: 'invalid url' })
          return
        }
        await chrome.tabs.create({ url })
        sendResponse({ ok: true })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'GET_JOCUMENT_AUTH') {
    void (async () => {
      const session = await getJocumentSession()
      if (!session?.accessToken) {
        sendResponse({ ok: true, signedIn: false, needsAuth: true })
        return
      }
      sendResponse({
        ok: true,
        signedIn: true,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken ?? null,
        userId: session.userId ?? null,
        email: session.email ?? null,
        supabaseUrl: session.supabaseUrl,
        anonKey: session.anonKey,
        expiresAt: session.expiresAt ?? null,
      })
    })()
    return true
  }

  if (msg?.type === 'FORM_AGENT_PERSIST_MESSAGE') {
    void (async () => {
      try {
        const session = await getJocumentSession()
        if (!session?.accessToken || !session.userId) {
          sendResponse({ ok: false, needsAuth: true })
          return
        }
        const documentId =
          typeof msg.documentId === 'string' ? msg.documentId : ''
        const content = typeof msg.content === 'string' ? msg.content : ''
        const role = msg.role === 'assistant' ? 'assistant' : 'user'
        const sessionId =
          typeof msg.sessionId === 'string' && msg.sessionId
            ? msg.sessionId
            : crypto.randomUUID()
        if (!documentId) {
          sendResponse({ ok: false, error: 'missing documentId' })
          return
        }
        await persistFormAgentMessage(session, {
          messageId: typeof msg.messageId === 'string' ? msg.messageId : null,
          documentId,
          sessionId,
          role,
          content,
          countTowardQuota: msg.countTowardQuota === true && role === 'assistant',
        })
        sendResponse({ ok: true })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'FORM_AGENT_LOAD_MESSAGES') {
    void (async () => {
      try {
        const session = await getJocumentSession()
        if (!session?.accessToken) {
          sendResponse({ ok: false, needsAuth: true, rows: [] })
          return
        }
        const documentId =
          typeof msg.documentId === 'string' ? msg.documentId : ''
        if (!documentId) {
          sendResponse({ ok: false, error: 'missing documentId', rows: [] })
          return
        }
        const rows = await loadFormAgentMessages(session, documentId)
        sendResponse({ ok: true, rows })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          rows: [],
        })
      }
    })()
    return true
  }

  if (msg?.type === 'SET_PREFERRED_APP_ORIGIN') {
    void (async () => {
      const raw = typeof msg.origin === 'string' ? msg.origin.trim() : ''
      if (!raw) {
        await chrome.storage.local.remove(PREFERRED_APP_ORIGIN_KEY)
        sendResponse({ ok: true, appOrigin: await resolveAppOrigin(null) })
        return
      }
      try {
        const u = new URL(raw)
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          sendResponse({ ok: false, error: 'invalid origin' })
          return
        }
        if (!isPlausibleAppOrigin(u.origin)) {
          sendResponse({
            ok: false,
            error:
              'That does not look like the Jocument app. Use http://localhost:5176 (or your deployed app URL).',
          })
          return
        }
        const origin = u.origin
        await chrome.storage.local.set({ [PREFERRED_APP_ORIGIN_KEY]: origin })
        sendResponse({ ok: true, appOrigin: origin })
      } catch {
        sendResponse({ ok: false, error: 'invalid url' })
      }
    })()
    return true
  }

  if (msg?.type === 'RESOLVE_APP_ORIGIN') {
    void (async () => {
      const session = await getJocumentSession()
      sendResponse({ ok: true, appOrigin: await resolveAppOrigin(session) })
    })()
    return true
  }

  if (msg?.type === 'FORM_COPILOT_READY') {
    void chrome.storage.local.set({
      lastFormCopilotPing: {
        at: Date.now(),
        href: typeof msg.href === 'string' ? msg.href : '',
        frame: typeof msg.frame === 'string' ? msg.frame : '',
      },
    })
    sendResponse({ ok: true })
    return true
  }

  if (msg?.type === 'PING_FORM_COPILOT_TAB') {
    void (async () => {
      const tabId = sender.tab?.id ?? msg.tabId
      if (!tabId) {
        sendResponse({ ok: false, error: 'no tab' })
        return
      }
      try {
        const results = await chrome.tabs.sendMessage(tabId, {
          type: 'PING_FORM_COPILOT',
        })
        sendResponse({ ok: true, result: results })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'GET_FORM_DOC_LINK') {
    void (async () => {
      const fieldKey = typeof msg.fieldKey === 'string' ? msg.fieldKey : ''
      const map = await getFormDocMap()
      const hit = fieldKey ? map[fieldKey] : null
      sendResponse({
        ok: true,
        documentId: hit?.documentId ?? null,
        title: hit?.title ?? null,
        plaintext: typeof hit?.plaintext === 'string' ? hit.plaintext : null,
      })
    })()
    return true
  }

  if (msg?.type === 'GET_FORM_DRAFTS_FOR_PAGE') {
    void (async () => {
      const prefix =
        typeof msg.pagePrefix === 'string' ? msg.pagePrefix : ''
      const map = await getFormDocMap()
      /** @type {Record<string, { plaintext: string, documentId?: string, label?: string }>} */
      const out = {}
      if (prefix) {
        for (const [key, val] of Object.entries(map)) {
          if (!key.startsWith(prefix)) continue
          if (!val || typeof val.plaintext !== 'string') continue
          if (!val.plaintext.trim()) continue
          out[key] = {
            plaintext: val.plaintext,
            documentId: val.documentId,
            label: val.label,
          }
        }
      }
      sendResponse({ ok: true, drafts: out })
    })()
    return true
  }

  if (msg?.type === 'SAVE_FORM_DRAFT') {
    void (async () => {
      try {
        const fieldKey = typeof msg.fieldKey === 'string' ? msg.fieldKey : ''
        if (!fieldKey) {
          sendResponse({ ok: false, error: 'missing fieldKey' })
          return
        }
        const plaintext = typeof msg.plaintext === 'string' ? msg.plaintext : ''
        const map = await getFormDocMap()
        const prev = map[fieldKey] || {}
        map[fieldKey] = {
          ...prev,
          fieldKey,
          plaintext,
          title:
            typeof msg.title === 'string'
              ? msg.title
              : prev.title || 'Form draft',
          label: typeof msg.label === 'string' ? msg.label : prev.label,
          hostname:
            typeof msg.hostname === 'string' ? msg.hostname : prev.hostname,
          documentId:
            typeof msg.documentId === 'string'
              ? msg.documentId
              : prev.documentId,
          updatedAt: Date.now(),
        }
        await setFormDocMap(map)
        sendResponse({ ok: true })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'ENSURE_FORM_DOC') {
    void (async () => {
      try {
        const fieldKey = typeof msg.fieldKey === 'string' ? msg.fieldKey : ''
        const hostname = typeof msg.hostname === 'string' ? msg.hostname : 'site'
        const label = typeof msg.label === 'string' ? msg.label : 'field'
        if (!fieldKey) {
          sendResponse({ ok: false, error: 'missing fieldKey' })
          return
        }
        const map = await getFormDocMap()
        const existing = map[fieldKey]
        if (existing?.documentId) {
          sendResponse({
            ok: true,
            documentId: existing.documentId,
            title: existing.title,
            plaintext:
              typeof existing.plaintext === 'string' ? existing.plaintext : null,
          })
          return
        }
        const session = await getJocumentSession()
        if (!session?.accessToken) {
          sendResponse({ ok: false, needsAuth: true, error: 'not signed in' })
          return
        }
        const title = `Form · ${hostname} · ${label}`.slice(0, 120)
        const documentId = await createUserDocument(session, title)
        map[fieldKey] = {
          ...(existing || {}),
          documentId,
          title,
          updatedAt: Date.now(),
          hostname,
          label,
          plaintext:
            typeof existing?.plaintext === 'string' ? existing.plaintext : '',
        }
        await setFormDocMap(map)
        sendResponse({ ok: true, documentId, title })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'SYNC_FORM_DOC') {
    void (async () => {
      try {
        const documentId =
          typeof msg.documentId === 'string' ? msg.documentId : ''
        if (!documentId) {
          sendResponse({ ok: false, error: 'missing documentId' })
          return
        }
        const session = await getJocumentSession()
        if (!session?.accessToken) {
          sendResponse({ ok: false, needsAuth: true, error: 'not signed in' })
          return
        }
        const body =
          msg.body && typeof msg.body === 'object' ? msg.body : { content: [] }
        await syncDocumentBodyJson(session, documentId, body)

        const fieldKey = typeof msg.fieldKey === 'string' ? msg.fieldKey : ''
        const plaintext = typeof msg.plaintext === 'string' ? msg.plaintext : null
        if (fieldKey && plaintext != null) {
          const map = await getFormDocMap()
          const prev = map[fieldKey] || {}
          map[fieldKey] = {
            ...prev,
            documentId,
            plaintext,
            updatedAt: Date.now(),
          }
          await setFormDocMap(map)
        }

        sendResponse({ ok: true })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'FORM_TRACK_PASTE') {
    void (async () => {
      try {
        await ensureLoaded()
        const hit = findLatestCopy({ maxAgeMs: 600_000 })
        const documentId =
          typeof msg.documentId === 'string' ? msg.documentId : ''
        const pastedText =
          typeof msg.pastedText === 'string' ? msg.pastedText : ''
        const session = await getJocumentSession()
        if (!documentId || !session?.accessToken) {
          sendResponse({
            ok: false,
            needsAuth: !session?.accessToken,
            url: hit?.url ?? null,
            hostname: hit?.hostname ?? null,
          })
          return
        }
        // Always record for the AI report (URL optional — same as editor telemetry).
        await insertFlaggedPaste(session, {
          documentId,
          sourcePageUrl: hit?.url ?? null,
          pastedText,
        })
        sendResponse({
          ok: true,
          url: hit?.url ?? null,
          hostname: hit?.hostname ?? null,
        })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'FORM_AUTOFILL_REQUEST') {
    void (async () => {
      try {
        const session = await getJocumentSession()
        if (!session?.accessToken) {
          sendResponse({ ok: false, needsAuth: true, error: 'not signed in' })
          return
        }
        const documentId =
          typeof msg.documentId === 'string' ? msg.documentId : ''
        if (!documentId) {
          sendResponse({ ok: false, error: 'missing documentId' })
          return
        }
        const result = await requestPlatformAutofill(session, {
          documentId,
          prefix: typeof msg.prefix === 'string' ? msg.prefix : '',
          suffix: typeof msg.suffix === 'string' ? msg.suffix : '',
        })
        sendResponse({
          ok: true,
          completion: result.completion,
          quotaBlocked: Boolean(result.quotaBlocked),
          quota: result.quota ?? null,
        })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'FORM_AUTOFILL_ACCEPT') {
    void (async () => {
      try {
        const session = await getJocumentSession()
        if (!session?.accessToken) {
          sendResponse({ ok: false, needsAuth: true })
          return
        }
        const documentId =
          typeof msg.documentId === 'string' ? msg.documentId : ''
        const acceptedText =
          typeof msg.acceptedText === 'string' ? msg.acceptedText : ''
        if (!documentId || !acceptedText.trim()) {
          sendResponse({ ok: false, error: 'missing fields' })
          return
        }
        await logPlatformAutofillAcceptance(session, {
          documentId,
          acceptedText,
        })
        sendResponse({ ok: true })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }
})

function isPlausibleAppOrigin(origin) {
  try {
    const u = new URL(origin)
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return true
    if (/jocument/i.test(u.hostname)) return true
    if (u.hostname.endsWith('.vercel.app')) return true
    return false
  } catch {
    return false
  }
}

function normalizeJocumentSession(msg) {
  const accessToken =
    typeof msg.accessToken === 'string' ? msg.accessToken.trim() : ''
  const supabaseUrl =
    typeof msg.supabaseUrl === 'string' ? msg.supabaseUrl.trim() : ''
  const anonKey = typeof msg.anonKey === 'string' ? msg.anonKey.trim() : ''
  if (!accessToken || !supabaseUrl || !anonKey) return null
  let appOrigin = typeof msg.appOrigin === 'string' ? msg.appOrigin.trim() : ''
  if (!appOrigin) {
    try {
      appOrigin = new URL(supabaseUrl).origin
    } catch {
      appOrigin = ''
    }
  }
  return {
    accessToken,
    refreshToken:
      typeof msg.refreshToken === 'string' ? msg.refreshToken : null,
    expiresAt: typeof msg.expiresAt === 'number' ? msg.expiresAt : null,
    supabaseUrl: supabaseUrl.replace(/\/$/, ''),
    anonKey,
    appOrigin: appOrigin.replace(/\/$/, ''),
    email: typeof msg.email === 'string' ? msg.email : null,
    userId: typeof msg.userId === 'string' ? msg.userId : null,
    storedAt: Date.now(),
  }
}

async function getJocumentSession() {
  const data = await chrome.storage.local.get(JOCUMENT_SESSION_KEY)
  const s = data[JOCUMENT_SESSION_KEY]
  if (!s || typeof s.accessToken !== 'string') return null
  return s
}

/**
 * Prefer: user-set origin → session handoff origin (if not a wrong localhost port
 * with no matching tab) → open Jocument tab → first reachable localhost port.
 */
async function resolveAppOrigin(session) {
  const stored = await chrome.storage.local.get(PREFERRED_APP_ORIGIN_KEY)
  let preferred =
    typeof stored[PREFERRED_APP_ORIGIN_KEY] === 'string'
      ? stored[PREFERRED_APP_ORIGIN_KEY].replace(/\/$/, '')
      : ''
  // Drop stale wrong values (e.g. a form site saved by mistake)
  if (preferred && !isPlausibleAppOrigin(preferred)) {
    await chrome.storage.local.remove(PREFERRED_APP_ORIGIN_KEY)
    preferred = ''
  }
  if (preferred) return preferred

  const fromSession =
    typeof session?.appOrigin === 'string' ? session.appOrigin.replace(/\/$/, '') : ''

  const tabOrigin = await findOpenAppOrigin()
  if (tabOrigin) return tabOrigin

  if (fromSession && !isLocalhostOrigin(fromSession)) return fromSession

  if (fromSession && isLocalhostOrigin(fromSession)) {
    const hit = await findReachableLocalOrigin()
    if (hit) return hit
    return fromSession
  }

  const hit = await findReachableLocalOrigin()
  if (hit) return hit

  return 'http://localhost:5176'
}

function isLocalhostOrigin(origin) {
  try {
    const h = new URL(origin).hostname
    return h === 'localhost' || h === '127.0.0.1'
  } catch {
    return false
  }
}

async function findOpenAppOrigin() {
  try {
    const tabs = await chrome.tabs.query({})
    for (const tab of tabs) {
      if (!tab.url || !/^https?:\/\//.test(tab.url)) continue
      let u
      try {
        u = new URL(tab.url)
      } catch {
        continue
      }
      const path = u.pathname || ''
      if (
        path.startsWith('/dashboard') ||
        path.startsWith('/login') ||
        path.startsWith('/document/') ||
        /jocument/i.test(tab.title || '')
      ) {
        // Prefer non-extension app shells
        if (u.hostname.includes('supabase')) continue
        return u.origin
      }
    }
  } catch {
    /* ignore */
  }
  return null
}

async function findReachableLocalOrigin() {
  for (const port of LOCAL_APP_PORTS) {
    const origin = `http://localhost:${port}`
    try {
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 350)
      const res = await fetch(origin + '/', {
        method: 'GET',
        signal: ctrl.signal,
        cache: 'no-store',
      })
      clearTimeout(t)
      // Vite responds 200; anything that connects counts
      if (res.status > 0) return origin
    } catch {
      /* try next */
    }
  }
  return null
}

async function getFormDocMap() {
  const data = await chrome.storage.local.get(FORM_DOC_MAP_KEY)
  const map = data[FORM_DOC_MAP_KEY]
  return map && typeof map === 'object' ? map : {}
}

async function setFormDocMap(map) {
  await chrome.storage.local.set({ [FORM_DOC_MAP_KEY]: map })
}

async function supabaseRpc(session, fnName, args) {
  const url = `${session.supabaseUrl}/rest/v1/rpc/${fnName}`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: session.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
      Prefer: 'return=representation',
    },
    body: JSON.stringify(args ?? {}),
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = text
  }
  if (!res.ok) {
    const msg =
      (json && typeof json === 'object' && (json.message || json.error)) ||
      text ||
      `HTTP ${res.status}`
    throw new Error(String(msg))
  }
  return json
}

async function createUserDocument(session, title) {
  const id = await supabaseRpc(session, 'create_user_document', {
    p_title: title || 'Untitled document',
  })
  if (typeof id !== 'string' || !id) {
    throw new Error('create_user_document returned no id')
  }
  return id
}

async function syncDocumentBodyJson(session, documentId, body) {
  await supabaseRpc(session, 'sync_document_body_json', {
    p_document_id: documentId,
    p_body: body,
  })
}

async function insertFlaggedPaste(session, { documentId, sourcePageUrl, pastedText }) {
  const url = `${session.supabaseUrl}/rest/v1/document_flagged_events`
  const preview = String(pastedText || '').slice(0, 2000)
  const sourceUrl =
    typeof sourcePageUrl === 'string' && /^https?:\/\//i.test(sourcePageUrl)
      ? sourcePageUrl
      : null
  // Match editor telemetry shape so DocumentReportPage highlights + sources work.
  const payload = {
    session_id: 'form-copilot',
    seq: Date.now(),
    steps_json: null,
    meta: {
      insertedTextPreview: preview,
      ...(sourceUrl ? { sourcePageUrl: sourceUrl } : {}),
      source: 'form-copilot',
    },
    ...(sourceUrl ? { source_page_url: sourceUrl } : {}),
  }
  const body = {
    document_id: documentId,
    kind: 'external_paste',
    source_page_url: sourceUrl,
    payload,
  }
  if (session.userId) body.user_id = session.userId

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: session.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const t = await res.text()
    throw new Error(t || `flagged insert ${res.status}`)
  }
}

/** Platform autofill edge function — same body as autofillClient.requestAutofillCompletion. */
async function requestPlatformAutofill(session, { documentId, prefix, suffix }) {
  const fnUrl = `${session.supabaseUrl}/functions/v1/autofill`
  const trimmedPrefix = String(prefix || '').slice(-1500)
  if (trimmedPrefix.trim().length < 10) {
    return { completion: null }
  }
  const res = await fetch(fnUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: session.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
    },
    body: JSON.stringify({
      documentId,
      workspaceTabId: null,
      prefix: trimmedPrefix,
      suffix: String(suffix || '').slice(0, 200),
    }),
  })
  const json = await res.json().catch(() => ({}))
  if (res.status === 429) {
    return { completion: null, quotaBlocked: true, quota: json.quota }
  }
  if (!res.ok) {
    throw new Error(json.error || `autofill ${res.status}`)
  }
  return {
    completion: typeof json.completion === 'string' ? json.completion : null,
    quota: json.quota,
  }
}

/** Same as autofillClient.logAutofillAcceptance → ai_usage_events for the report. */
async function logPlatformAutofillAcceptance(session, { documentId, acceptedText }) {
  const text = String(acceptedText || '').trim()
  if (!text) return false
  const userId = session.userId
  if (!userId) return false
  const url = `${session.supabaseUrl}/rest/v1/ai_usage_events`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: session.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({
      user_id: userId,
      document_id: documentId,
      provider: 'groq',
      feature: 'autofill',
      workspace_tab_id: null,
      accepted_text: text.slice(0, 500),
      approx_tokens: Math.max(1, Math.round(text.length / 4)),
    }),
  })
  if (!res.ok) {
    const t = await res.text()
    throw new Error(t || `ai_usage_events ${res.status}`)
  }
  return true
}

async function persistFormAgentMessage(
  session,
  { messageId, documentId, sessionId, role, content, countTowardQuota },
) {
  const rowId =
    typeof messageId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      messageId,
    )
      ? messageId
      : crypto.randomUUID()

  const url = `${session.supabaseUrl}/rest/v1/document_agent_messages`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: session.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({
      id: rowId,
      document_id: documentId,
      user_id: session.userId,
      session_id: sessionId,
      role,
      content: String(content || ''),
      tool_calls: null,
      model: null,
      workspace_tab_id: 'form-copilot',
    }),
  })
  if (!res.ok) {
    const t = await res.text()
    throw new Error(t || `document_agent_messages ${res.status}`)
  }

  if (countTowardQuota && role === 'assistant') {
    const approxTokens = Math.max(1, Math.round(String(content || '').length / 4))
    const usageUrl = `${session.supabaseUrl}/rest/v1/ai_usage_events`
    const usageRes = await fetch(usageUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: session.anonKey,
        Authorization: `Bearer ${session.accessToken}`,
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        user_id: session.userId,
        document_id: documentId,
        provider: 'openai',
        feature: 'agent',
        approx_tokens: approxTokens,
        workspace_tab_id: 'form-copilot',
      }),
    })
    if (!usageRes.ok) {
      const t = await usageRes.text()
      console.warn('[form-agent] usage insert', t || usageRes.status)
    }
  }
}

async function loadFormAgentMessages(session, documentId) {
  const params = new URLSearchParams({
    select:
      'id,document_id,user_id,session_id,role,content,tool_calls,model,workspace_tab_id,created_at',
    document_id: `eq.${documentId}`,
    order: 'created_at.asc',
    limit: '200',
  })
  if (session.userId) {
    params.set('user_id', `eq.${session.userId}`)
  }
  const url = `${session.supabaseUrl}/rest/v1/document_agent_messages?${params}`
  const res = await fetch(url, {
    headers: {
      apikey: session.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
    },
  })
  if (!res.ok) {
    const t = await res.text()
    throw new Error(t || `load agent messages ${res.status}`)
  }
  const data = await res.json()
  return Array.isArray(data) ? data : []
}
