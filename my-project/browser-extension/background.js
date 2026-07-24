/** @typedef {{ url: string, title: string, hostname: string, copiedAt: number, tabId?: number }} CopyEntry */

const STORAGE_KEY = 'pasteSourceCopies'
const SESSION_LATEST_KEY = 'pasteSourceLatest'
const JOCUMENT_SESSION_KEY = 'jocumentSession'
const FORM_DOC_MAP_KEY = 'jocumentFormDocMap'
const PREFERRED_APP_ORIGIN_KEY = 'preferredAppOrigin'
const MAX_ENTRIES = 40
const VERSION = '0.3.26'
const LOCAL_APP_PORTS = [5176, 5175, 5173, 5174, 3000]
/** Re-fetch admin feature toggles at most this often. */
const FEATURE_PERMS_TTL_MS = 30_000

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
        // Prefer a fresh DB read; fall back to handoff payload if offline.
        const withPerms = await ensureFeaturePermissions(session, { force: true })
        await chrome.storage.local.set({ [JOCUMENT_SESSION_KEY]: withPerms })
        sendResponse({
          ok: true,
          featurePermissions: withPerms.featurePermissions ?? null,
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

  if (msg?.type === 'CLEAR_JOCUMENT_SESSION') {
    void (async () => {
      await chrome.storage.local.remove(JOCUMENT_SESSION_KEY)
      sendResponse({ ok: true })
    })()
    return true
  }

  if (msg?.type === 'GET_JOCUMENT_SESSION') {
    void (async () => {
      let session = await getJocumentSession()
      if (session?.accessToken) {
        session = await ensureFeaturePermissions(session)
        await chrome.storage.local.set({ [JOCUMENT_SESSION_KEY]: session })
      }
      const appOrigin = await resolveAppOrigin(session)
      const perms = session?.featurePermissions ?? null
      sendResponse({
        ok: true,
        signedIn: Boolean(session?.accessToken),
        email: session?.email ?? null,
        appOrigin,
        expiresAt: session?.expiresAt ?? null,
        featurePermissions: perms,
        canUseAiAutofill: canUseAiAutofill(perms),
        canUseAiAgent: canUseAiAgent(perms),
        canViewAiReport: canViewAiReport(perms),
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
        // Never open editor/login paths on a random host (e.g. signupgenius.com/document/…).
        try {
          const u = new URL(url)
          const path = u.pathname || ''
          if (
            (path.startsWith('/document/') ||
              path.startsWith('/login') ||
              path.startsWith('/dashboard')) &&
            !isPlausibleAppOrigin(u.origin)
          ) {
            const session = await getJocumentSession()
            const fixed = await resolveAppOrigin(session)
            const safe = `${fixed}${path}${u.search}${u.hash}`
            await chrome.tabs.create({ url: safe })
            sendResponse({ ok: true, rewritten: true, appOrigin: fixed })
            return
          }
        } catch {
          /* fall through to open as-is */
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
      let session = await getJocumentSession()
      if (!session?.accessToken) {
        sendResponse({ ok: true, signedIn: false, needsAuth: true })
        return
      }
      session = await ensureFeaturePermissions(session)
      await chrome.storage.local.set({ [JOCUMENT_SESSION_KEY]: session })
      const perms = session.featurePermissions ?? null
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
        featurePermissions: perms,
        canUseAiAutofill: canUseAiAutofill(perms),
        canUseAiAgent: canUseAiAgent(perms),
        canViewAiReport: canViewAiReport(perms),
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
          workspaceTabId:
            typeof msg.workspaceTabId === 'string' && msg.workspaceTabId
              ? msg.workspaceTabId
              : 'form-copilot',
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
      const hostname =
        typeof hit?.hostname === 'string' ? hit.hostname : ''
      const hostHit = hostname ? map[hostMapKey(hostname)] : null
      let documentId = hit?.documentId ?? hostHit?.documentId ?? null
      let tabId = typeof hit?.tabId === 'string' ? hit.tabId : null
      let plaintext =
        typeof hit?.plaintext === 'string' ? hit.plaintext : null
      let html = typeof hit?.html === 'string' ? hit.html : null
      let comments = Array.isArray(hit?.comments) ? hit.comments : null

      // Pull latest tab body from cloud so doc-editor edits/comments appear here.
      try {
        const session = await getJocumentSession()
        if (session?.accessToken && documentId && tabId) {
          // Optional brief wait so an in-flight doc-editor body+workspace flush lands.
          const waitMs =
            typeof msg.waitMs === 'number' && msg.waitMs > 0
              ? Math.min(msg.waitMs, 1500)
              : 0
          if (waitMs) await new Promise((r) => setTimeout(r, waitMs))

          const row = await fetchDocumentRow(session, documentId)
          const workspace = parseFormWorkspace(row?.workspace_json)
          const tabBody =
            workspace?.tabBodies && workspace.tabBodies[tabId]
              ? workspace.tabBodies[tabId]
              : null
          // Multi-tab: never fall back to doc_body_json (wrong page). Single-tab OK.
          const multiTab = Boolean(workspace?.tabs && workspace.tabs.length > 1)
          const body =
            tabBody ||
            (!multiTab ? row?.doc_body_json : null) ||
            null
          if (body && typeof body === 'object' && !Array.isArray(body)) {
            const pagePlain = plainTextFromEigenBody(body)
            const label =
              typeof hit?.label === 'string' ? hit.label : ''
            const sectionPlain = label
              ? extractFormSectionPlain(pagePlain, label)
              : null
            const localPlain = typeof plaintext === 'string' ? plaintext : ''
            const localLen = localPlain.trim().length
            let pulledText = false

            // Only adopt cloud section text when it has real content, or when
            // local is already empty. An empty ## section match must NOT wipe
            // a good local/form draft (heading-only / structure-mismatch cases).
            if (typeof sectionPlain === 'string' && sectionPlain.trim()) {
              plaintext = sectionPlain
              html = plainTextToFormHtml(sectionPlain)
              pulledText = true
            } else if (
              typeof sectionPlain === 'string' &&
              !sectionPlain.trim() &&
              !localLen
            ) {
              plaintext = ''
              html = plainTextToFormHtml('')
              pulledText = true
            }
            // Do NOT dump the whole pagePlain into a single field when the
            // section heading isn't found — that clobbers the field with every
            // other ## section (or looks like a wipe after the next sync).

            const fieldPlain = String(plaintext || '')
            const cloudThreads = extractFormCommentsFromEigenBody(body)
            const relevant = cloudThreads.filter((t) => {
              if (!t.quote) return Boolean(t.text)
              return fieldPlain.includes(t.quote)
            })
            // Merge comments onto whatever text we kept; don't clear local
            // comments unless we actually pulled cloud text or cloud has threads.
            if (relevant.length > 0 || pulledText) {
              comments = relevant
              const baseHtml =
                typeof html === 'string' && html.trim()
                  ? html
                  : plainTextToFormHtml(fieldPlain)
              html =
                relevant.length > 0
                  ? applyFormCommentsToHtml(baseHtml, relevant)
                  : baseHtml
            }
            if ((pulledText || relevant.length > 0) && fieldKey && hit) {
              map[fieldKey] = {
                ...hit,
                plaintext: plaintext ?? hit.plaintext ?? '',
                html: html ?? hit.html,
                comments: comments ?? hit.comments,
                updatedAt: Date.now(),
              }
              await setFormDocMap(map)
            }
          }
        }
      } catch (err) {
        console.warn('GET_FORM_DOC_LINK cloud pull:', err)
      }

      sendResponse({
        ok: true,
        documentId,
        tabId,
        title: hostHit?.title ?? hit?.title ?? null,
        plaintext,
        html,
        comments,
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
        const html = typeof msg.html === 'string' ? msg.html : undefined
        const comments = normalizeFormComments(msg.comments)
        const map = await getFormDocMap()
        const prev = map[fieldKey] || {}
        const hostname =
          typeof msg.hostname === 'string' ? msg.hostname : prev.hostname
        const pagePath =
          typeof msg.pagePath === 'string' ? msg.pagePath : prev.pagePath
        const pageKey =
          hostname && pagePath
            ? formPageKey(hostname, pagePath)
            : typeof prev.pageKey === 'string'
              ? prev.pageKey
              : undefined
        map[fieldKey] = {
          ...prev,
          fieldKey,
          plaintext,
          ...(typeof html === 'string' ? { html } : {}),
          ...(comments ? { comments } : {}),
          title:
            typeof msg.title === 'string'
              ? msg.title
              : prev.title || 'Form draft',
          label: typeof msg.label === 'string' ? msg.label : prev.label,
          hostname,
          pagePath,
          pageKey,
          pageTitle:
            typeof msg.pageTitle === 'string' ? msg.pageTitle : prev.pageTitle,
          documentId:
            typeof msg.documentId === 'string'
              ? msg.documentId
              : prev.documentId,
          tabId:
            typeof msg.tabId === 'string' && msg.tabId
              ? msg.tabId
              : prev.tabId,
          order:
            typeof prev.order === 'number' ? prev.order : Date.now(),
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
        const session = await getJocumentSession()
        if (!session?.accessToken) {
          sendResponse({ ok: false, needsAuth: true, error: 'not signed in' })
          return
        }
        const pagePath =
          typeof msg.pagePath === 'string' && msg.pagePath
            ? msg.pagePath
            : '/'
        const pageTitle =
          typeof msg.pageTitle === 'string' ? msg.pageTitle : ''
        const fieldIndex =
          typeof msg.fieldIndex === 'number' ? msg.fieldIndex : null
        const map = await getFormDocMap()
        const result = await ensureHostDocAndPageTab(session, {
          map,
          fieldKey,
          hostname,
          label,
          pagePath,
          pageTitle,
          fieldIndex,
        })
        await setFormDocMap(map)
        sendResponse({
          ok: true,
          documentId: result.documentId,
          tabId: result.tabId,
          title: result.title,
          plaintext:
            typeof map[fieldKey]?.plaintext === 'string'
              ? map[fieldKey].plaintext
              : null,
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

  if (msg?.type === 'SYNC_FORM_DOC') {
    void (async () => {
      try {
        const session = await getJocumentSession()
        if (!session?.accessToken) {
          sendResponse({ ok: false, needsAuth: true, error: 'not signed in' })
          return
        }
        const fieldKey = typeof msg.fieldKey === 'string' ? msg.fieldKey : ''
        const plaintext = typeof msg.plaintext === 'string' ? msg.plaintext : ''
        const map = await getFormDocMap()
        const prev = fieldKey ? map[fieldKey] || {} : {}
        const hostname =
          typeof msg.hostname === 'string'
            ? msg.hostname
            : typeof prev.hostname === 'string'
              ? prev.hostname
              : 'site'
        const label =
          typeof msg.label === 'string'
            ? msg.label
            : typeof prev.label === 'string'
              ? prev.label
              : 'field'
        const pagePath =
          typeof msg.pagePath === 'string' && msg.pagePath
            ? msg.pagePath
            : typeof prev.pagePath === 'string'
              ? prev.pagePath
              : '/'
        const pageTitle =
          typeof msg.pageTitle === 'string'
            ? msg.pageTitle
            : typeof prev.pageTitle === 'string'
              ? prev.pageTitle
              : ''
        const fieldIndex =
          typeof msg.fieldIndex === 'number'
            ? msg.fieldIndex
            : typeof prev.fieldIndex === 'number'
              ? prev.fieldIndex
              : null

        if (!fieldKey) {
          sendResponse({ ok: false, error: 'missing fieldKey' })
          return
        }

        const ensured = await ensureHostDocAndPageTab(session, {
          map,
          fieldKey,
          hostname,
          label,
          pagePath,
          pageTitle,
          fieldIndex,
        })
        const html = typeof msg.html === 'string' ? msg.html : undefined
        const comments = normalizeFormComments(msg.comments)
        map[fieldKey] = {
          ...(map[fieldKey] || {}),
          documentId: ensured.documentId,
          tabId: ensured.tabId,
          pageKey: ensured.pageKey,
          pagePath,
          pageTitle,
          hostname,
          plaintext,
          ...(typeof html === 'string' ? { html } : {}),
          ...(comments ? { comments } : {}),
          label,
          fieldIndex:
            typeof fieldIndex === 'number' ? fieldIndex : map[fieldKey]?.fieldIndex,
          order: fieldSortOrder(fieldKey, fieldIndex, map[fieldKey]?.order),
          updatedAt: Date.now(),
        }
        // Merge live DOM snapshot so blank/untouched fields still get ## sections.
        if (Array.isArray(msg.pageFields)) {
          for (const raw of msg.pageFields) {
            if (!raw || typeof raw !== 'object') continue
            const fk = typeof raw.fieldKey === 'string' ? raw.fieldKey : ''
            if (!fk) continue
            const prevField = map[fk] || {}
            const snapPlain =
              typeof raw.plaintext === 'string' ? raw.plaintext : ''
            // Current field uses the editor plaintext (may be ahead of DOM).
            const nextPlain = fk === fieldKey ? plaintext : snapPlain
            const snapIdx =
              typeof raw.fieldIndex === 'number' ? raw.fieldIndex : null
            map[fk] = {
              ...prevField,
              documentId: ensured.documentId,
              tabId: ensured.tabId,
              pageKey: ensured.pageKey,
              pagePath,
              pageTitle,
              hostname,
              plaintext: nextPlain,
              label:
                typeof raw.label === 'string' && raw.label
                  ? formFieldLabel(raw.label)
                  : formFieldLabel(prevField.label || 'Field'),
              fieldIndex:
                snapIdx != null
                  ? snapIdx
                  : typeof prevField.fieldIndex === 'number'
                    ? prevField.fieldIndex
                    : null,
              order: fieldSortOrder(fk, snapIdx, prevField.order),
              updatedAt: Date.now(),
            }
          }
        }
        await syncFormPageFields(session, {
          map,
          documentId: ensured.documentId,
          tabId: ensured.tabId,
          pageKey: ensured.pageKey,
          tabLabel: ensured.tabLabel,
          currentFieldKey: fieldKey,
        })
        await setFormDocMap(map)
        sendResponse({
          ok: true,
          documentId: ensured.documentId,
          tabId: ensured.tabId,
        })
      } catch (err) {
        console.error('[form-copilot] SYNC_FORM_DOC', err)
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
        let session = await getJocumentSession()
        if (!session?.accessToken) {
          sendResponse({ ok: false, needsAuth: true, error: 'not signed in' })
          return
        }
        session = await ensureFeaturePermissions(session)
        if (!canUseAiAutofill(session.featurePermissions)) {
          sendResponse({
            ok: false,
            permissionDenied: true,
            error: 'AI autofill is disabled for this account',
          })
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

function normalizeFeaturePermissions(raw) {
  if (!raw || typeof raw !== 'object') return null
  return {
    ai_autofill_enabled: Boolean(
      /** @type {{ ai_autofill_enabled?: unknown }} */ (raw).ai_autofill_enabled ??
        true,
    ),
    ai_report_visible: Boolean(
      /** @type {{ ai_report_visible?: unknown }} */ (raw).ai_report_visible ??
        true,
    ),
    ai_agent_enabled: Boolean(
      /** @type {{ ai_agent_enabled?: unknown }} */ (raw).ai_agent_enabled ??
        true,
    ),
  }
}

/** Match web app helpers — missing row fails open. */
function canUseAiAutofill(perms) {
  return perms?.ai_autofill_enabled ?? true
}

function canUseAiAgent(perms) {
  return perms?.ai_agent_enabled ?? true
}

function canViewAiReport(perms) {
  return perms?.ai_report_visible ?? true
}

function normalizeJocumentSession(msg) {
  const accessToken =
    typeof msg.accessToken === 'string' ? msg.accessToken.trim() : ''
  const supabaseUrl =
    typeof msg.supabaseUrl === 'string' ? msg.supabaseUrl.trim() : ''
  const anonKey = typeof msg.anonKey === 'string' ? msg.anonKey.trim() : ''
  if (!accessToken || !supabaseUrl || !anonKey) return null
  let appOrigin = typeof msg.appOrigin === 'string' ? msg.appOrigin.trim() : ''
  if (appOrigin && !isPlausibleAppOrigin(appOrigin)) {
    // Ignore handoffs that somehow report a form-site origin.
    appOrigin = ''
  }
  if (!appOrigin) {
    try {
      const supabaseOrigin = new URL(supabaseUrl).origin
      // Supabase project host is not the web app — leave empty so resolveAppOrigin
      // can pick localhost / preferred / open tab.
      if (isPlausibleAppOrigin(supabaseOrigin)) appOrigin = supabaseOrigin
    } catch {
      appOrigin = ''
    }
  }
  const featurePermissions = normalizeFeaturePermissions(msg.featurePermissions)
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
    featurePermissions,
    featurePermissionsFetchedAt: featurePermissions ? Date.now() : null,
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
 * Load admin feature toggles from user_feature_permissions (own-row SELECT).
 * Cached on the session for FEATURE_PERMS_TTL_MS.
 */
async function fetchFeaturePermissions(session) {
  if (!session?.accessToken || !session.supabaseUrl || !session.anonKey) {
    return null
  }
  const userId =
    typeof session.userId === 'string' && session.userId ? session.userId : null
  const filter = userId
    ? `user_id=eq.${encodeURIComponent(userId)}`
    : null
  // Prefer filter by user_id; RLS also restricts to own row when omitted.
  const qs = filter
    ? `${filter}&select=ai_autofill_enabled,ai_report_visible,ai_agent_enabled&limit=1`
    : `select=ai_autofill_enabled,ai_report_visible,ai_agent_enabled&limit=1`
  const url = `${session.supabaseUrl}/rest/v1/user_feature_permissions?${qs}`
  const res = await fetch(url, {
    headers: {
      apikey: session.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
    },
  })
  if (!res.ok) return null
  const json = await res.json().catch(() => null)
  const row = Array.isArray(json) ? json[0] : json
  return normalizeFeaturePermissions(row)
}

async function ensureFeaturePermissions(session, { force = false } = {}) {
  if (!session) return session
  const fetchedAt =
    typeof session.featurePermissionsFetchedAt === 'number'
      ? session.featurePermissionsFetchedAt
      : 0
  const freshEnough =
    !force &&
    session.featurePermissions &&
    Date.now() - fetchedAt < FEATURE_PERMS_TTL_MS
  if (freshEnough) return session

  try {
    const perms = await fetchFeaturePermissions(session)
    if (perms) {
      return {
        ...session,
        featurePermissions: perms,
        featurePermissionsFetchedAt: Date.now(),
      }
    }
  } catch {
    /* keep cached / handoff perms */
  }
  return session
}

/**
 * Prefer: user-set origin → session handoff origin (if not a wrong localhost port
 * with no matching tab) → open Jocument tab → first reachable localhost port.
 *
 * Never treat arbitrary sites (SignUpGenius, etc.) as the app just because they
 * happen to have /login or /document/ paths.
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

  let fromSession =
    typeof session?.appOrigin === 'string' ? session.appOrigin.replace(/\/$/, '') : ''
  if (fromSession && !isPlausibleAppOrigin(fromSession)) {
    fromSession = ''
  }

  // Session origin first (real handoff from the app), then open app tabs.
  if (fromSession && !isLocalhostOrigin(fromSession)) return fromSession

  const tabOrigin = await findOpenAppOrigin()
  if (tabOrigin) return tabOrigin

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
      if (!isPlausibleAppOrigin(u.origin)) continue
      if (u.hostname.includes('supabase')) continue
      const path = u.pathname || ''
      if (
        path.startsWith('/dashboard') ||
        path.startsWith('/login') ||
        path.startsWith('/document/') ||
        path === '/' ||
        /jocument/i.test(tab.title || '')
      ) {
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

function hostMapKey(hostname) {
  return `__host__:${hostname || 'site'}`
}

function formHostTitle(hostname) {
  return `Form · ${hostname || 'site'}`.slice(0, 120)
}

function formFieldLabel(label) {
  const t = String(label || 'Field')
    .replace(/\s+/g, ' ')
    .replace(/\*+\s*$/g, '')
    .trim()
  return (t || 'Field').slice(0, 60)
}

/** Page top → bottom. Prefer explicit index, then `|#{n}` from fieldKey. */
function fieldSortOrder(fieldKey, fieldIndex, storedOrder) {
  if (typeof fieldIndex === 'number' && Number.isFinite(fieldIndex) && fieldIndex >= 0) {
    return fieldIndex
  }
  const m = String(fieldKey || '').match(/\|#(\d+)$/)
  if (m) return Number(m[1])
  if (typeof storedOrder === 'number' && Number.isFinite(storedOrder)) return storedOrder
  return 9999
}

/** Collapse /viewform vs /formResponse (and trailing slash) to one page identity. */
function normalizePagePath(pagePath) {
  let path = String(pagePath || '/')
  if (!path.startsWith('/')) path = `/${path}`
  const published = path.match(/\/forms\/d\/e\/([^/]+)/i)
  if (published) return `/forms/d/e/${published[1]}`
  const editId = path.match(/\/forms\/d\/([^/]+)/i)
  if (editId && editId[1].toLowerCase() !== 'e') {
    return `/forms/d/${editId[1]}`
  }
  return path.replace(/\/+$/, '') || '/'
}

function formPageKey(hostname, pagePath) {
  return `${hostname || 'site'}|${normalizePagePath(pagePath)}`
}

function pageMapKey(pageKey) {
  return `__page__:${pageKey}`
}

/** Stable workspace tab id for a site page (not per field). */
function pageTabId(pageKey) {
  let h = 2166136261
  const s = String(pageKey || '')
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `fp-${(h >>> 0).toString(16)}`
}

function cleanPageTitle(pageTitle) {
  return String(pageTitle || '')
    .replace(/\s+/g, ' ')
    .replace(/\s*-\s*Google Forms\s*$/i, '')
    .replace(/\s*[|–—-]\s*.*$/, '')
    .trim()
}

function formPageTabLabel(pageTitle, pagePath) {
  const path = String(pagePath || '/')
  const title = cleanPageTitle(pageTitle)

  // Google Forms: path leaf is always "viewform" — use the form title instead.
  if (/\/forms\//i.test(path)) {
    if (title && title.length > 1 && !/^(viewform|formresponse)$/i.test(title)) {
      return title.slice(0, 48)
    }
    return 'Google Form'
  }

  const parts = path.split('/').filter(Boolean)
  // Prefer path semantics so /profile vs /apply aren't both "Neopply".
  if (parts.some((p) => /^apply$/i.test(p))) return 'Application'
  if (parts.some((p) => /^profile$/i.test(p))) return 'Profile'
  for (let i = parts.length - 1; i >= 0; i--) {
    const seg = parts[i]
    if (!seg || /^[0-9a-f-]{20,}$/i.test(seg)) continue
    if (/^(viewform|formresponse|edit|view)$/i.test(seg)) continue
    const pretty = decodeURIComponent(seg)
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
    if (pretty) return pretty.slice(0, 48)
  }
  if (title && title.length > 2) return title.slice(0, 48)
  return 'Page'
}

function emptyFormBody() {
  return { content: [], plainFallback: '' }
}

function isEmptyFormBody(body) {
  if (!body || typeof body !== 'object') return true
  const plain = typeof body.plainFallback === 'string' ? body.plainFallback.trim() : ''
  if (plain) return false
  return !Array.isArray(body.content) || body.content.length === 0
}

/** Editor default tabs (UUID "Tab 1") that steal/show last-synced page bodies. */
function isOrphanDefaultTab(t) {
  if (!t || typeof t.id !== 'string') return false
  if (t.id.startsWith('fp-') || t.id.startsWith('gform-')) return false
  const label = String(t.label || '').trim()
  return label === 'Tab 1' || label === 'Untitled' || /^Tab \d+$/i.test(label)
}

function pruneOrphanDefaultTabs(tabs, tabBodies) {
  const list = Array.isArray(tabs) ? tabs : []
  const hasFormTab = list.some((t) => typeof t?.id === 'string' && t.id.startsWith('fp-'))
  if (!hasFormTab) return { tabs: list, tabBodies: tabBodies || {} }
  /** @type {{ id: string, label: string }[]} */
  const nextTabs = []
  /** @type {Record<string, unknown>} */
  const nextBodies = { ...(tabBodies || {}) }
  for (const t of list) {
    if (isOrphanDefaultTab(t)) {
      delete nextBodies[t.id]
      continue
    }
    nextTabs.push(t)
  }
  return {
    tabs: nextTabs.length > 0 ? nextTabs : list,
    tabBodies: nextBodies,
  }
}

/**
 * Older syncs hashed /viewform vs /formResponse separately and created several
 * "Viewform" tabs. Only fold those noise labels into the canonical tab —
 * never touch distinctly named form tabs (would replace their content).
 */
function collapseRedundantFormTabs(tabs, tabBodies, canonicalTabId, tabLabel) {
  if (!Array.isArray(tabs) || tabs.length <= 1) {
    return { tabs: tabs || [], tabBodies: tabBodies || {} }
  }
  // Only path-leaf leftovers — NOT real form titles like "Edit test".
  const noiseLabel = /^(viewform|formresponse|form response)$/i
  /** @type {{ id: string, label: string }[]} */
  const keep = []
  /** @type {Record<string, unknown>} */
  const bodies = { ...(tabBodies || {}) }
  let canonicalBody = bodies[canonicalTabId]

  for (const t of tabs) {
    if (!t || typeof t.id !== 'string') continue
    if (t.id === canonicalTabId) {
      keep.push({ id: t.id, label: tabLabel || t.label || 'Page' })
      continue
    }
    const label = String(t.label || '')
    if (noiseLabel.test(label)) {
      const body = bodies[t.id]
      // Prefer keeping whatever is already in the canonical tab; only adopt
      // noise-tab body when canonical is empty (never overwrite real content).
      if (isEmptyFormBody(canonicalBody) && !isEmptyFormBody(body)) {
        canonicalBody = body
      }
      delete bodies[t.id]
      continue
    }
    keep.push({ id: t.id, label: label || 'Page' })
  }

  if (!keep.some((t) => t.id === canonicalTabId)) {
    keep.push({ id: canonicalTabId, label: tabLabel || 'Page' })
  }
  if (!isEmptyFormBody(canonicalBody)) bodies[canonicalTabId] = canonicalBody
  else if (bodies[canonicalTabId] == null) bodies[canonicalTabId] = emptyFormBody()

  return { tabs: keep, tabBodies: bodies }
}

function plainTextToFormBody(plain) {
  const normalized = String(plain ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = normalized.length === 0 ? [''] : normalized.split('\n')
  const content = lines.map((line) => {
    const paraId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()
        : `P${Date.now().toString(36).toUpperCase()}`
    const heading = line.match(/^##\s+(.+?)\s*$/)
    const text = heading ? heading[1] : line
    /** @type {Record<string, unknown>} */
    const para = {
      type: 'paragraph',
      paraId,
      content: [
        {
          type: 'run',
          content: [{ type: 'text', text }],
          formatting: {
            fontSize: heading ? 30 : 22,
            fontFamily: { ascii: 'Arial', hAnsi: 'Arial' },
            ...(heading ? { bold: true, boldCs: true } : {}),
          },
        },
      ],
    }
    if (heading) {
      para.formatting = { styleId: 'Heading2' }
    }
    return para
  })
  return { content, plainFallback: normalized }
}

/** @param {unknown} raw */
function normalizeFormComments(raw) {
  if (!Array.isArray(raw)) return null
  const out = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const text = typeof item.text === 'string' ? item.text.trim() : ''
    if (!text) continue
    out.push({
      id: typeof item.id === 'string' ? item.id : `c-${out.length + 1}`,
      text,
      quote: typeof item.quote === 'string' ? item.quote : '',
      resolved: Boolean(item.resolved),
      updatedAt:
        typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
    })
  }
  return out.length > 0 ? out : null
}

function eigenCommentParagraph(text) {
  return {
    type: 'paragraph',
    formatting: {},
    content: [
      {
        type: 'run',
        formatting: {},
        content: [{ type: 'text', text: String(text || '') }],
      },
    ],
  }
}

function runPlainText(run) {
  if (!run || !Array.isArray(run.content)) return ''
  return run.content
    .filter((p) => p && p.type === 'text')
    .map((p) => String(p.text || ''))
    .join('')
}

/**
 * Attach form TipTap comments onto EigenPal body (comments[] + range markers)
 * so DocxEditorApp can show them.
 */
function attachFormCommentsToBody(body, threads, author = 'You') {
  if (!Array.isArray(threads) || threads.length === 0) return body
  const content = Array.isArray(body.content)
    ? body.content.map((p) =>
        p && typeof p === 'object'
          ? { ...p, content: Array.isArray(p.content) ? [...p.content] : p.content }
          : p,
      )
    : []
  const comments = []
  let nextId = 1

  for (const thread of threads) {
    const text = String(thread?.text || '').trim()
    if (!text) continue
    const id = nextId++
    const quote = String(thread.quote || '').trim()
    comments.push({
      id,
      author,
      date:
        typeof thread.updatedAt === 'string' && thread.updatedAt
          ? thread.updatedAt
          : new Date().toISOString(),
      done: Boolean(thread.resolved),
      content: [eigenCommentParagraph(text)],
    })
    if (!quote) continue

    let placed = false
    for (let pi = 0; pi < content.length && !placed; pi++) {
      const para = content[pi]
      if (!para || para.type !== 'paragraph' || !Array.isArray(para.content)) continue
      const items = para.content
      for (let ri = 0; ri < items.length; ri++) {
        const item = items[ri]
        if (!item || item.type !== 'run') continue
        const full = runPlainText(item)
        const idx = full.indexOf(quote)
        if (idx < 0) continue
        const before = full.slice(0, idx)
        const after = full.slice(idx + quote.length)
        const fmt =
          item.formatting && typeof item.formatting === 'object'
            ? { ...item.formatting }
            : {}
        /** @type {unknown[]} */
        const replacement = []
        if (before) {
          replacement.push({
            type: 'run',
            formatting: fmt,
            content: [{ type: 'text', text: before }],
          })
        }
        replacement.push({ type: 'commentRangeStart', id })
        replacement.push({
          type: 'run',
          formatting: fmt,
          content: [{ type: 'text', text: quote }],
        })
        replacement.push({ type: 'commentRangeEnd', id })
        if (after) {
          replacement.push({
            type: 'run',
            formatting: fmt,
            content: [{ type: 'text', text: after }],
          })
        }
        para.content = [...items.slice(0, ri), ...replacement, ...items.slice(ri + 1)]
        content[pi] = para
        placed = true
        break
      }
    }
  }

  return { ...body, content, comments }
}

function eigenCommentPlainText(comment) {
  const parts = []
  const blocks = Array.isArray(comment?.content) ? comment.content : []
  for (const block of blocks) {
    if (!block || typeof block !== 'object' || block.type !== 'paragraph') continue
    if (!Array.isArray(block.content)) continue
    for (const run of block.content) {
      if (run && run.type === 'run') parts.push(runPlainText(run))
    }
  }
  return parts.join('').trim()
}

function plainTextFromEigenBody(body) {
  if (!body || typeof body !== 'object') return ''
  const content = Array.isArray(body.content) ? body.content : []
  if (content.length === 0 && typeof body.plainFallback === 'string') {
    return body.plainFallback
  }
  const lines = []
  for (const block of content) {
    if (!block || typeof block !== 'object' || block.type !== 'paragraph') continue
    const items = Array.isArray(block.content) ? block.content : []
    let line = ''
    for (const item of items) {
      if (item && item.type === 'run') line += runPlainText(item)
    }
    const isHeading =
      block.formatting?.styleId === 'Heading2' ||
      items.some(
        (it) =>
          it?.formatting?.bold && (it.formatting.fontSize || 0) >= 28,
      )
    if (isHeading && line && !line.startsWith('## ')) lines.push(`## ${line}`)
    else lines.push(line)
  }
  return lines.join('\n').replace(/\n+$/, '')
}

function extractFormCommentsFromEigenBody(body) {
  const comments = Array.isArray(body?.comments) ? body.comments : []
  if (comments.length === 0) return []
  const quotes = new Map()
  const content = Array.isArray(body.content) ? body.content : []
  for (const block of content) {
    if (!block || block.type !== 'paragraph' || !Array.isArray(block.content))
      continue
    let activeId = null
    let buf = ''
    for (const item of block.content) {
      if (!item || typeof item !== 'object') continue
      if (item.type === 'commentRangeStart' && typeof item.id === 'number') {
        activeId = item.id
        buf = ''
      } else if (item.type === 'commentRangeEnd' && typeof item.id === 'number') {
        if (activeId != null) quotes.set(activeId, buf)
        activeId = null
        buf = ''
      } else if (item.type === 'run' && activeId != null) {
        buf += runPlainText(item)
      }
    }
  }
  const threads = []
  for (const c of comments) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'number') continue
    const text = eigenCommentPlainText(c)
    if (!text) continue
    threads.push({
      id: `eigen-${c.id}`,
      text,
      quote: quotes.get(c.id) || '',
      resolved: Boolean(c.done),
      updatedAt: typeof c.date === 'string' ? c.date : null,
    })
  }
  return threads
}

function escapeHtmlText(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function plainTextToFormHtml(plain) {
  const normalized = String(plain ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (!normalized) return '<p></p>'
  return normalized
    .split('\n')
    .map((line) => {
      const escaped = escapeHtmlText(line)
      return `<p>${escaped || '<br>'}</p>`
    })
    .join('')
}

function applyFormCommentsToHtml(html, threads) {
  let out = String(html || '')
  if (!Array.isArray(threads)) return out
  for (const t of threads) {
    const quote = String(t?.quote || '')
    const text = String(t?.text || '').trim()
    if (!quote || !text) continue
    const id = String(t.id)
    if (out.includes(`data-doc-comment-id="${escapeHtmlText(id)}"`)) continue
    const escapedQuote = escapeHtmlText(quote)
    const idx = out.indexOf(escapedQuote)
    if (idx < 0) continue
    const attrs = [
      `data-doc-comment-id="${escapeHtmlText(id)}"`,
      `data-doc-comment-text="${escapeHtmlText(text)}"`,
      t.resolved ? 'data-doc-comment-resolved="true"' : '',
      t.updatedAt
        ? `data-doc-comment-updated="${escapeHtmlText(String(t.updatedAt))}"`
        : '',
      `class="docs-comment-range${t.resolved ? ' docs-comment-range--resolved' : ''}"`,
    ]
      .filter(Boolean)
      .join(' ')
    out =
      out.slice(0, idx) +
      `<span ${attrs}>${escapedQuote}</span>` +
      out.slice(idx + escapedQuote.length)
  }
  return out
}

function extractFormSectionPlain(pagePlain, label) {
  const rawWant = String(label || '').trim().toLowerCase()
  if (!rawWant) return null
  const baseWant = rawWant.replace(/\s*\(\d+\)\s*$/, '').trim()
  const lines = String(pagePlain || '').replace(/\r\n/g, '\n').split('\n')
  const tryMatch = (exact) => {
    let capturing = false
    const out = []
    for (const line of lines) {
      const heading = line.match(/^##\s+(.+?)\s*$/)
      if (heading) {
        if (capturing) break
        const got = heading[1].trim().toLowerCase()
        const baseGot = got.replace(/\s*\(\d+\)\s*$/, '').trim()
        capturing = exact ? got === rawWant : baseGot === baseWant
        continue
      }
      if (capturing) out.push(line)
    }
    if (!capturing && out.length === 0) return null
    return out.join('\n').replace(/^\n+/, '').replace(/\n+$/, '')
  }
  return tryMatch(true) ?? tryMatch(false)
}

/** Combine per-field drafts into one page body with ## headings (oldest / top-of-page first). */
function buildFormPagePlain(sections) {
  const sorted = [...sections].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order
    return String(a.fieldKey).localeCompare(String(b.fieldKey))
  })
  // Strip prior "(n)" then renumber in sorted order so headings match page order.
  const baseOf = (label) =>
    formFieldLabel(label).replace(/\s*\(\d+\)\s*$/, '').trim() || 'Field'
  const counts = new Map()
  for (const s of sorted) {
    const base = baseOf(s.label)
    counts.set(base, (counts.get(base) || 0) + 1)
  }
  const seen = new Map()
  if (sorted.length === 0) return ''
  return sorted
    .map((s) => {
      const base = baseOf(s.label)
      let label = base
      if ((counts.get(base) || 0) > 1) {
        const n = (seen.get(base) || 0) + 1
        seen.set(base, n)
        label = `${base} (${n})`
      }
      const body = String(s.text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
      return `## ${label}\n\n${body}`.trimEnd()
    })
    .join('\n\n')
}

function parseFormWorkspace(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  if (json.v !== 1 || !Array.isArray(json.tabs)) return null
  const tabs = []
  for (const t of json.tabs) {
    if (!t || typeof t !== 'object') continue
    if (typeof t.id !== 'string' || typeof t.label !== 'string') continue
    tabs.push({ id: t.id, label: t.label })
  }
  if (tabs.length === 0) return null
  const rawBodies =
    json.tabBodies && typeof json.tabBodies === 'object' && !Array.isArray(json.tabBodies)
      ? { ...json.tabBodies }
      : {}
  const activeId =
    typeof json.activeId === 'string' && tabs.some((t) => t.id === json.activeId)
      ? json.activeId
      : tabs[0].id
  return { v: 1, tabs, activeId, tabBodies: rawBodies }
}

function buildFormWorkspacePayload(tabs, activeId, tabBodies, opts = {}) {
  const keepBodies = opts.keepBodies === true
  const markFormSync = opts.markFormSync === true
  /** @type {Record<string, unknown>} */
  const payload = {
    v: 1,
    tabs,
    activeId,
    // Form pages always keep tabBodies so a later editor save / single-tab
    // cleanup can't drop the only copy of field sections.
    tabBodies: tabs.length > 1 || keepBodies ? tabBodies : {},
  }
  // Editor Live only replaces the open section when this matches the tab id.
  if (markFormSync && typeof activeId === 'string' && activeId) {
    payload.lastFormSyncTabId = activeId
  }
  return payload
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

async function syncDocumentWorkspaceJson(session, documentId, workspace) {
  await supabaseRpc(session, 'sync_document_workspace_json', {
    p_document_id: documentId,
    p_workspace: workspace,
  })
}

async function fetchDocumentRow(session, documentId) {
  const url = `${session.supabaseUrl}/rest/v1/documents?id=eq.${encodeURIComponent(
    documentId,
  )}&select=id,title,doc_body_json,workspace_json`
  const res = await fetch(url, {
    headers: {
      apikey: session.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
    },
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  if (!res.ok) {
    throw new Error(text || `documents fetch ${res.status}`)
  }
  return Array.isArray(json) && json[0] ? json[0] : null
}

async function findFormDocByTitle(session, title) {
  if (!title) return null
  const url =
    `${session.supabaseUrl}/rest/v1/documents?` +
    `title=eq.${encodeURIComponent(title)}&deleted_at=is.null&` +
    `select=id,title,doc_body_json,workspace_json&order=updated_at.desc&limit=1`
  const res = await fetch(url, {
    headers: {
      apikey: session.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
    },
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  if (!res.ok || !Array.isArray(json) || json.length === 0) return null
  return json[0]
}

async function updateDocumentTitle(session, documentId, title) {
  const url = `${session.supabaseUrl}/rest/v1/documents?id=eq.${encodeURIComponent(
    documentId,
  )}`
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      apikey: session.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({ title }),
  })
  if (!res.ok) {
    const t = await res.text()
    throw new Error(t || `title update ${res.status}`)
  }
}

/**
 * One cloud document per website (hostname).
 * One workspace tab per webpage (Google Form id / path).
 * Each input field is a ## section inside that page tab.
 * Sync must only rewrite the active tab body — never siblings.
 */
async function ensureHostDocAndPageTab(
  session,
  { map, fieldKey, hostname, label, pagePath, pageTitle, fieldIndex },
) {
  const fieldEntry = map[fieldKey] || {}
  const hostKey = hostMapKey(hostname)
  const hostEntry = map[hostKey] || {}
  const title = formHostTitle(hostname)
  const pageKey = formPageKey(hostname, pagePath)
  const pKey = pageMapKey(pageKey)
  const pageEntry = map[pKey] || {}
  const tabId = pageTabId(pageKey)
  const tabLabel = formPageTabLabel(pageTitle, pagePath)

  let documentId =
    typeof hostEntry.documentId === 'string'
      ? hostEntry.documentId
      : typeof pageEntry.documentId === 'string'
        ? pageEntry.documentId
        : null

  if (!documentId && typeof fieldEntry.documentId === 'string') {
    // Reuse field→doc only when that field already belongs to this host doc.
    if (!fieldEntry.hostname || fieldEntry.hostname === hostname) {
      documentId = fieldEntry.documentId
    }
  }

  if (!documentId) {
    for (const [key, val] of Object.entries(map)) {
      if (key === fieldKey || key.startsWith('__')) continue
      if (val?.hostname === hostname && typeof val.documentId === 'string') {
        documentId = val.documentId
        break
      }
    }
  }

  if (!documentId) {
    const remote = await findFormDocByTitle(session, title)
    if (remote?.id) documentId = remote.id
  }

  if (!documentId) {
    documentId = await createUserDocument(session, title)
  }

  const row = await fetchDocumentRow(session, documentId)
  const workspace = parseFormWorkspace(row?.workspace_json)
  const docBody =
    row?.doc_body_json && typeof row.doc_body_json === 'object'
      ? row.doc_body_json
      : null

  // Keep the host title stable (Form · docs.google.com), not the last form name.
  if (row?.title && row.title !== title) {
    try {
      await updateDocumentTitle(session, documentId, title)
    } catch {
      /* non-fatal */
    }
  }

  let tabs = workspace ? [...workspace.tabs] : []
  /** @type {Record<string, unknown>} */
  let tabBodies = workspace ? { ...workspace.tabBodies } : {}

  // Drop only path-leaf junk tabs like "Viewform", never real form titles.
  ;({ tabs, tabBodies } = collapseRedundantFormTabs(
    tabs,
    tabBodies,
    tabId,
    tabLabel,
  ))
  ;({ tabs, tabBodies } = pruneOrphanDefaultTabs(tabs, tabBodies))

  // Migrate leftover per-form docs' single tabs (gform-*) into this host workspace
  // by keeping their bodies under the canonical fp-* tab id when labels match.
  for (const t of [...tabs]) {
    if (!t?.id || t.id === tabId) continue
    if (!String(t.id).startsWith('gform-')) continue
    if (String(t.label || '') !== tabLabel) continue
    if (tabBodies[tabId] == null && tabBodies[t.id] != null) {
      tabBodies[tabId] = tabBodies[t.id]
    }
    delete tabBodies[t.id]
    tabs = tabs.filter((x) => x.id !== t.id)
  }

  const hasTab = tabs.some((t) => t.id === tabId)
  if (!hasTab) {
    // Replace leftover editor "Tab 1" instead of keeping it beside form pages
    // (it always showed the last-synced body and looked like a replace bug).
    if (tabs.length === 1 && isOrphanDefaultTab(tabs[0])) {
      const oldId = tabs[0].id
      tabs = [{ id: tabId, label: tabLabel }]
      const nextBodies = { ...tabBodies }
      delete nextBodies[oldId]
      nextBodies[tabId] = emptyFormBody()
      tabBodies = nextBodies
    } else {
      // First extra real page: park existing doc body on the previous sole tab.
      if (tabs.length === 1) {
        const firstId = tabs[0].id
        if (tabBodies[firstId] == null && docBody) {
          tabBodies[firstId] = docBody
        }
      }
      tabs.push({ id: tabId, label: tabLabel })
      if (tabBodies[tabId] == null) tabBodies[tabId] = emptyFormBody()
    }
  } else {
    tabs = tabs.map((t) => (t.id === tabId ? { id: t.id, label: tabLabel } : t))
  }

  if (tabs.length === 0) {
    tabs = [{ id: tabId, label: tabLabel }]
    tabBodies = { [tabId]: tabBodies[tabId] || docBody || emptyFormBody() }
  }

  // Missing sibling bodies stay empty — never copy docBody onto them.
  for (const t of tabs) {
    if (tabBodies[t.id] == null) tabBodies[t.id] = emptyFormBody()
  }

  const payload = buildFormWorkspacePayload(tabs, tabId, tabBodies, {
    keepBodies: true,
  })
  await syncDocumentWorkspaceJson(session, documentId, payload)

  const order = fieldSortOrder(fieldKey, fieldIndex, fieldEntry.order)

  map[hostKey] = {
    ...hostEntry,
    documentId,
    title,
    hostname,
    updatedAt: Date.now(),
  }
  map[pKey] = {
    ...pageEntry,
    documentId,
    tabId,
    pageKey,
    pagePath,
    pageTitle,
    title: tabLabel,
    hostname,
    updatedAt: Date.now(),
  }
  map[fieldKey] = {
    ...fieldEntry,
    documentId,
    tabId,
    pageKey,
    pagePath,
    pageTitle,
    title,
    hostname,
    label: formFieldLabel(label),
    fieldIndex: typeof fieldIndex === 'number' ? fieldIndex : fieldEntry.fieldIndex,
    order,
    updatedAt: Date.now(),
    plaintext:
      typeof fieldEntry.plaintext === 'string' ? fieldEntry.plaintext : '',
  }

  return { documentId, tabId, title, pageKey, tabLabel }
}

/** Rebuild the page tab body from every field draft on that page. */
async function syncFormPageFields(
  session,
  { map, documentId, tabId, pageKey, tabLabel, currentFieldKey },
) {
  /** @type {{ fieldKey: string, label: string, text: string, order: number, comments?: unknown[] }[]} */
  const sections = []
  for (const [key, val] of Object.entries(map)) {
    if (!val || typeof val !== 'object') continue
    if (key.startsWith('__')) continue
    // Strict page match — only fields from this webpage. Never use bare tabId
    // (stale tabIds were pulling Profile fields into the Application tab).
    let samePage = false
    if (key === currentFieldKey) {
      samePage = true
    } else {
      const valPageKey =
        typeof val.pageKey === 'string' && val.pageKey
          ? val.pageKey
          : typeof val.hostname === 'string' && typeof val.pagePath === 'string'
            ? formPageKey(val.hostname, val.pagePath)
            : ''
      samePage = Boolean(valPageKey && valPageKey === pageKey)
    }
    if (!samePage) continue
    sections.push({
      fieldKey: key,
      label: formFieldLabel(val.label || 'Field'),
      text: typeof val.plaintext === 'string' ? val.plaintext : '',
      order: fieldSortOrder(key, val.fieldIndex, val.order),
      comments: Array.isArray(val.comments) ? val.comments : undefined,
    })
  }

  // Hard guarantee: never drop the field we were asked to sync.
  if (
    currentFieldKey &&
    map[currentFieldKey] &&
    !sections.some((s) => s.fieldKey === currentFieldKey)
  ) {
    const val = map[currentFieldKey]
    sections.push({
      fieldKey: currentFieldKey,
      label: formFieldLabel(val.label || 'Field'),
      text: typeof val.plaintext === 'string' ? val.plaintext : '',
      order: fieldSortOrder(currentFieldKey, val.fieldIndex, val.order),
      comments: Array.isArray(val.comments) ? val.comments : undefined,
    })
  }

  if (sections.length === 0) {
    throw new Error('syncFormPageFields: no field sections to write')
  }

  const plain = buildFormPagePlain(sections)
  let body = plainTextToFormBody(plain)
  /** @type {unknown[]} */
  const allComments = []
  for (const s of sections) {
    if (!Array.isArray(s.comments)) continue
    for (const c of s.comments) allComments.push(c)
  }
  const normalized = normalizeFormComments(allComments)
  if (normalized) {
    const author =
      typeof session.email === 'string' && session.email.includes('@')
        ? session.email.split('@')[0]
        : 'You'
    body = attachFormCommentsToBody(body, normalized, author || 'You')
  }

  const row = await fetchDocumentRow(session, documentId)
  const workspace = parseFormWorkspace(row?.workspace_json)
  const docBody =
    row?.doc_body_json && typeof row.doc_body_json === 'object'
      ? row.doc_body_json
      : null

  let tabs = workspace ? [...workspace.tabs] : []
  /** @type {Record<string, unknown>} */
  let tabBodies = workspace ? { ...workspace.tabBodies } : {}

  ;({ tabs, tabBodies } = collapseRedundantFormTabs(
    tabs,
    tabBodies,
    tabId,
    tabLabel || 'Page',
  ))

  if (!tabs.some((t) => t.id === tabId)) {
    if (tabs.length === 1) {
      const firstId = tabs[0].id
      if (tabBodies[firstId] == null && docBody) tabBodies[firstId] = docBody
    }
    tabs.push({ id: tabId, label: tabLabel || 'Page' })
  } else if (tabLabel) {
    tabs = tabs.map((t) =>
      t.id === tabId ? { id: t.id, label: tabLabel } : t,
    )
  }

  // Write ONLY the active form tab. Sibling tabs keep whatever they already
  // have — never copy docBody onto them (that was replacing every form with
  // the last one synced).
  const nextBodies = { ...tabBodies }
  for (const t of tabs) {
    if (t.id === tabId) continue
    if (nextBodies[t.id] == null) nextBodies[t.id] = emptyFormBody()
  }
  nextBodies[tabId] = body

  ;({ tabs, tabBodies } = collapseRedundantFormTabs(
    tabs,
    nextBodies,
    tabId,
    tabLabel || 'Page',
  ))
  // Re-apply after collapse so noise-merge can't clobber this sync.
  tabBodies[tabId] = body

  ;({ tabs, tabBodies } = pruneOrphanDefaultTabs(tabs, tabBodies))
  // Ensure the tab we just wrote survived prune.
  if (!tabs.some((t) => t.id === tabId)) {
    tabs = [...tabs, { id: tabId, label: tabLabel || 'Page' }]
  }
  tabBodies[tabId] = body

  await syncDocumentWorkspaceJson(
    session,
    documentId,
    buildFormWorkspacePayload(tabs, tabId, tabBodies, {
      keepBodies: true,
      markFormSync: true,
    }),
  )
  // Bump text_sync_revision so the open editor can Live-apply THIS tab only
  // (DocxEditorApp gates on workspace.lastFormSyncTabId === open tab).
  await syncDocumentBodyJson(session, documentId, body)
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
  {
    messageId,
    documentId,
    sessionId,
    role,
    content,
    workspaceTabId,
    countTowardQuota,
  },
) {
  const rowId =
    typeof messageId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      messageId,
    )
      ? messageId
      : crypto.randomUUID()
  const tabId =
    typeof workspaceTabId === 'string' && workspaceTabId
      ? workspaceTabId
      : 'form-copilot'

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
      workspace_tab_id: tabId,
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
        workspace_tab_id: tabId,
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
