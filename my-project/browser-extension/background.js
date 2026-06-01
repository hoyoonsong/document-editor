/** @typedef {{ url: string, title: string, hostname: string, copiedAt: number, tabId?: number }} CopyEntry */

const STORAGE_KEY = 'pasteSourceCopies'
const SESSION_LATEST_KEY = 'pasteSourceLatest'
const MAX_ENTRIES = 40
const VERSION = '0.1.8'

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

async function ensureScriptsInTab(tabId) {
  if (!tabId) return
  const tab = await chrome.tabs.get(tabId).catch(() => null)
  if (!tab?.url?.match(/^https?:\/\//)) return
  if (await pingCopyScript(tabId)) return
  await injectCopyScripts(tabId)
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
})
