importScripts('applicant-profile.js', 'form-page-label.js')

/** @typedef {{ url: string, title: string, hostname: string, copiedAt: number, tabId?: number }} CopyEntry */

const STORAGE_KEY = 'pasteSourceCopies'
const SESSION_LATEST_KEY = 'pasteSourceLatest'
const JOCUMENT_SESSION_KEY = 'jocumentSession'
const FORM_DOC_MAP_KEY = 'jocumentFormDocMap'
const FORM_TAB_AI_KEY = 'jocumentFormTabAiNames'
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

/** Dedupe RECORD_COPY per tab within this window (ms).
 *  Covers the copy event plus the ~80ms Cmd/Ctrl+C keyup fallback, and a
 *  second listener in another frame of the same tab. */
const COPY_DEDUPE_MS = 1500
const recentByTab = new Map()
/** Serializes RECORD_COPY so two listeners cannot both pass the dedupe check. */
let recordQueue = Promise.resolve()

function collapseNearDuplicateCopies(list) {
  const out = []
  for (const e of list) {
    const dup = out.find(
      (x) => x.url === e.url && Math.abs(x.copiedAt - e.copiedAt) < COPY_DEDUPE_MS,
    )
    if (!dup) out.push(e)
  }
  return out
}

async function loadEntries() {
  try {
    const data = await chrome.storage.local.get(STORAGE_KEY)
    const list = data[STORAGE_KEY]
    const loaded = Array.isArray(list) ? list.filter(isValidEntry) : []
    const collapsed = collapseNearDuplicateCopies(loaded)
    entries = collapsed
    if (collapsed.length !== loaded.length) await persistEntries()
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
  // These files are already in manifest.json. Registering them again stacked
  // a second listener, so every copy was stored twice. Drop any leftover
  // dynamic registration from older builds.
  if (!chrome.scripting?.unregisterContentScripts) return
  try {
    await chrome.scripting.unregisterContentScripts({ ids: COPY_SCRIPT_IDS })
  } catch {
    /* nothing registered */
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

async function injectFormMain(tabId) {
  if (!chrome.scripting?.executeScript || !tabId) return false
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content-form-main.js'],
      world: 'MAIN',
    })
    return true
  } catch {
    return false
  }
}

async function injectFormCopilot(tabId) {
  if (!chrome.scripting?.executeScript || !tabId) return false
  await injectFormMain(tabId)
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['form-page-label.js', 'content-form-copilot.js'],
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
  // Page-world writer has to be present even when the copilot script already is.
  await injectFormMain(tabId)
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
  const recentSameUrl = entries.find(
    (e) => e.url === url && Math.abs(copiedAt - e.copiedAt) < COPY_DEDUPE_MS,
  )
  if (
    recentSameUrl ||
    (prev && prev.url === url && Math.abs(copiedAt - prev.at) < COPY_DEDUPE_MS)
  ) {
    recentByTab.set(dedupeKey, { url, at: copiedAt })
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

const NEOPPLY_PROJECT_REF = 'sebwzugagzamomcicutc'
const NEOPPLY_SUPABASE_URL = 'https://sebwzugagzamomcicutc.supabase.co'
const NEOPPLY_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNlYnd6dWdhZ3phbW9tY2ljdXRjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTYwMDU3NDAsImV4cCI6MjA3MTU4MTc0MH0.icUihM_yXRdCWteUPBzz9HBE7revF2vTUMJ98g7gF5Q'
const NEOPPLY_SYNC_KEY = 'padderNeopplySync'

let neopplyImportInflight = null
let neopplyImportedToken = ''
let neopplyImportedAt = 0

function plainNeopplyText(value) {
  return String(value || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

function neopplyChoiceText(entry) {
  if (typeof entry === 'string') return entry.trim()
  if (entry && typeof entry === 'object' && entry.__other === true) {
    return String(entry.text || '').trim()
  }
  return ''
}

function neopplyAnswerObservation(field, value, answeredAt) {
  const label = plainNeopplyText(field.label || field.name || '')
  if (!label || value == null || value === '') return null
  const type = String(field.type || '').toLowerCase()
  const at = Date.parse(answeredAt)
  const updatedAt = Number.isFinite(at) ? at : Date.now()
  const options = Array.isArray(field.options)
    ? field.options.map((item) => plainNeopplyText(item)).filter(Boolean).slice(0, 40)
    : []

  if (type === 'checkbox' || type === 'select' || type === 'multiple_choice' || type === 'conditional') {
    let selected = []
    if (typeof value === 'boolean') selected = [value ? 'Yes' : 'No']
    else if (typeof value === 'string' && value.trim()) selected = [value.trim()]
    else if (Array.isArray(value)) selected = value.map(neopplyChoiceText).filter(Boolean)
    else selected = [neopplyChoiceText(value)].filter(Boolean)
    if (selected.length === 0) return null
    return {
      label,
      question: label,
      value: selected.join(', '),
      kind: type === 'checkbox' || selected.length > 1 ? 'checkbox' : 'choice',
      options: options.length ? options : selected,
      selected,
      source: 'neopply',
      hostname: 'neopply.com',
      updatedAt,
    }
  }

  let text = ''
  if (typeof value === 'string' || typeof value === 'number') text = String(value).trim()
  else if (typeof value === 'boolean') text = value ? 'Yes' : 'No'
  else if (Array.isArray(value)) text = value.map(neopplyChoiceText).filter(Boolean).join(', ')
  else if (value && typeof value === 'object') {
    if (typeof value.address === 'string' && value.address.trim()) text = value.address.trim()
    else if (value.__other === true) text = String(value.text || '').trim()
    else {
      const place = [value.city, value.state, value.country]
        .map((part) => (typeof part === 'string' ? part.trim() : ''))
        .filter(Boolean)
        .join(', ')
      text = place
    }
  }
  if (!text || text.startsWith('data:')) return null
  return {
    label,
    question: label,
    value: text.slice(0, 4000),
    kind: 'text',
    source: 'neopply',
    hostname: 'neopply.com',
    updatedAt,
  }
}

function walkNeopplyFields(fields, answers, answeredAt, out) {
  if (!Array.isArray(fields) || !answers || typeof answers !== 'object') return
  for (const item of fields) {
    if (!item || typeof item !== 'object') continue
    const type = String(item.type || '').toLowerCase()
    if (type === 'page' || type === 'section') {
      walkNeopplyFields(item.items, answers, answeredAt, out)
      walkNeopplyFields(item.fields, answers, answeredAt, out)
      continue
    }
    if (type === 'conditional' || Array.isArray(item.branches)) {
      const key = typeof item.key === 'string' ? item.key : item.id
      if (key && Object.prototype.hasOwnProperty.call(answers, key)) {
        const obs = neopplyAnswerObservation(item, answers[key], answeredAt)
        if (obs) out.push(obs)
      }
      for (const branch of item.branches || []) {
        walkNeopplyFields(branch?.fields, answers, answeredAt, out)
      }
      continue
    }
    const key = typeof item.key === 'string' ? item.key : typeof item.id === 'string' ? item.id : ''
    if (!key || key === 'profile' || key === 'coalition_common') continue
    if (!Object.prototype.hasOwnProperty.call(answers, key)) continue
    const obs = neopplyAnswerObservation(item, answers[key], answeredAt)
    if (obs) out.push(obs)
  }
}

function profileObservationsFromNeopply(profile, updatedAt) {
  if (!profile || typeof profile !== 'object') return []
  const out = []
  const push = (label, value, slot) => {
    const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
    if (!text) return
    out.push({
      label,
      value: text,
      slot,
      source: 'neopply',
      hostname: 'neopply.com',
      kind: 'text',
      updatedAt,
    })
  }
  const full =
    profile.full_name ||
    [profile.given_name, profile.family_name].filter(Boolean).join(' ')
  push('Full name', full, 'full_name')
  push('First name', profile.given_name, 'given_name')
  push('Last name', profile.family_name, 'family_name')
  push('Email', profile.email, 'email')
  push('Phone', profile.phone_number, 'phone')
  push('Date of birth', profile.date_of_birth, 'date_of_birth')
  push('Sex', profile.sex, 'sex')
  push('Street', profile.address_line1, 'address_line1')
  push('Address line 2', profile.address_line2, 'address_line2')
  push('City', profile.address_city, 'address_city')
  push('State', profile.address_state, 'address_state')
  push('ZIP', profile.address_postal_code, 'address_postal_code')
  push('Country', profile.address_country, 'address_country')
  push('Personal statement', profile.personal_statement, 'personal_statement')
  push(
    'Parent / guardian',
    profile.parent_guardian_name ||
      [profile.parent_guardian_first_name, profile.parent_guardian_last_name].filter(Boolean).join(' '),
    'parent_guardian_name',
  )
  push('Parent email', profile.parent_guardian_email, 'parent_guardian_email')
  push('Parent phone', profile.parent_guardian_phone, 'parent_guardian_phone')
  push('Parent street', profile.parent_address_line1)
  push('Parent city', profile.parent_address_city)
  push('Parent state', profile.parent_address_state)
  push('Parent ZIP', profile.parent_address_postal_code)
  push('Parent country', profile.parent_address_country)
  push(
    'Emergency contact',
    profile.emergency_contact_name ||
      [profile.emergency_contact_first_name, profile.emergency_contact_last_name]
        .filter(Boolean)
        .join(' '),
    'emergency_contact_name',
  )
  push('Emergency phone', profile.emergency_contact_phone, 'emergency_contact_phone')
  push('Emergency email', profile.emergency_contact_email)
  push('Emergency relation', profile.emergency_contact_relation)
  push('Parent relation', profile.parent_guardian_relation)
  return out
}

async function neopplyRpc(accessToken, name) {
  const res = await fetch(`${NEOPPLY_SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: NEOPPLY_ANON_KEY,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  })
  if (!res.ok) return null
  return res.json()
}

async function importNeopplyAccount(accessToken) {
  const token = typeof accessToken === 'string' ? accessToken.trim() : ''
  if (!token) return { ok: false, imported: 0 }
  if (token === neopplyImportedToken && Date.now() - neopplyImportedAt < 45_000) {
    return { ok: true, imported: 0, cached: true }
  }
  if (neopplyImportInflight) return neopplyImportInflight
  neopplyImportInflight = (async () => {
    try {
      const [snapshot, past] = await Promise.all([
        neopplyRpc(token, 'get_profile_snapshot'),
        neopplyRpc(token, 'my_past_form_responses_v1'),
      ])
      const observations = []
      const rows = Array.isArray(past) ? past.slice() : []
      rows.sort((a, b) => Date.parse(a?.answered_at || '') - Date.parse(b?.answered_at || ''))
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue
        const answers = row.answers && typeof row.answers === 'object' ? row.answers : {}
        const answeredAt = typeof row.answered_at === 'string' ? row.answered_at : ''
        const at = Date.parse(answeredAt)
        if (answers.profile && typeof answers.profile === 'object') {
          observations.push(
            ...profileObservationsFromNeopply(
              answers.profile,
              Number.isFinite(at) ? at : Date.now(),
            ),
          )
        }
        walkNeopplyFields(row.fields, answers, answeredAt, observations)
      }
      if (snapshot && typeof snapshot === 'object') {
        observations.push(...profileObservationsFromNeopply(snapshot, Date.now()))
      }
      if (observations.length > 0) {
        await self.PadderApplicantProfile.rememberObservations(observations, { force: true })
      }
      neopplyImportedToken = token
      neopplyImportedAt = Date.now()
      await chrome.storage.local.set({
        [NEOPPLY_SYNC_KEY]: {
          at: Date.now(),
          imported: observations.length,
          ok: true,
        },
      })
      return { ok: true, imported: observations.length }
    } catch {
      await chrome.storage.local.set({
        [NEOPPLY_SYNC_KEY]: { at: Date.now(), imported: 0, ok: false },
      })
      return { ok: false, imported: 0 }
    } finally {
      neopplyImportInflight = null
    }
  })()
  return neopplyImportInflight
}

async function refreshNeopplyFromTabs() {
  try {
    const tabs = await chrome.tabs.query({})
    let token = ''
    for (const tab of tabs) {
      if (!tab?.id) continue
      try {
        const resp = await chrome.tabs.sendMessage(
          tab.id,
          { type: 'SYNC_NEOPPLY' },
          { frameId: 0 },
        )
        if (resp?.accessToken) {
          token = resp.accessToken
          break
        }
      } catch {
        /* tab has no content script */
      }
    }
    if (!token) {
      const prev = await chrome.storage.local.get(NEOPPLY_SYNC_KEY)
      if (!prev?.[NEOPPLY_SYNC_KEY]?.missing) {
        await chrome.storage.local.set({
          [NEOPPLY_SYNC_KEY]: { at: Date.now(), imported: 0, ok: false, missing: true },
        })
      }
      return { ok: false, missing: true }
    }
    return importNeopplyAccount(token)
  } catch {
    return { ok: false }
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'RECORD_COPY') {
    const job = recordQueue.then(() => recordCopyEntry(msg, sender))
    recordQueue = job.then(
      () => {},
      () => {},
    )
    void (async () => {
      try {
        const result = await job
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
        // A handoff that races ahead of the profile load must not wipe the name.
        if (!session.displayName) {
          const prev = await getJocumentSession()
          if (
            prev &&
            prev.userId === session.userId &&
            typeof prev.displayName === 'string' &&
            prev.displayName.trim()
          ) {
            session.displayName = prev.displayName.trim()
          }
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
      let displayName = null
      if (session?.accessToken) {
        session = await ensureFeaturePermissions(session)
        displayName = await resolveSessionAuthor(session)
        await chrome.storage.local.set({ [JOCUMENT_SESSION_KEY]: session })
      }
      const appOrigin = await resolveAppOrigin(session)
      const perms = session?.featurePermissions ?? null
      sendResponse({
        ok: true,
        signedIn: Boolean(session?.accessToken),
        email: session?.email ?? null,
        displayName,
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
              'That does not look like the Padder app. Use http://localhost:5176 (or your deployed app URL).',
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
      const liveFieldText = typeof msg.fieldText === 'string' ? msg.fieldText : ''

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
          const docBody =
            row?.doc_body_json &&
            typeof row.doc_body_json === 'object' &&
            !Array.isArray(row.doc_body_json)
              ? row.doc_body_json
              : null
          const body =
            tabBody ||
            (!multiTab ? docBody : null) ||
            null
          if (body && typeof body === 'object' && !Array.isArray(body)) {
            const pagePlain = plainTextFromEigenBody(body)
            const label =
              (typeof hit?.label === 'string' && hit.label) ||
              (typeof msg.label === 'string' ? msg.label : '')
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
            // Tab snapshot and doc_body_json can each hold the threads. Keep a
            // comment when its quote is in this field — section text, the saved
            // draft, or the live form box — not when it merely has no quote.
            const cloudThreads = dedupeFormThreads([
              ...formThreadsFromBody(body),
              ...(docBody && docBody !== body ? formThreadsFromBody(docBody) : []),
            ])
            const haystacks = [sectionPlain, fieldPlain, localPlain, liveFieldText]
            let relevant = threadsForFieldText(cloudThreads, haystacks)
            if (relevant.length === 0 && Array.isArray(hit?.comments)) {
              relevant = threadsForFieldText(
                normalizeFormComments(hit.comments) || [],
                haystacks,
              )
            }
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

  if (msg?.type === 'PULL_FORM_PAGE_FROM_DOC') {
    void (async () => {
      try {
        const prefix = typeof msg.pagePrefix === 'string' ? msg.pagePrefix : ''
        const result = await pullFormPageDrafts(prefix)
        sendResponse(result)
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'IMPORT_NEOPPLY') {
    void (async () => {
      try {
        const result = await importNeopplyAccount(msg.accessToken)
        sendResponse(result)
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'GET_APPLICANT_PROFILE') {
    void (async () => {
      try {
        await Promise.race([
          refreshNeopplyFromTabs(),
          new Promise((resolve) => setTimeout(resolve, 2500)),
        ])
        const profile = await self.PadderApplicantProfile.readProfile()
        const sync = await chrome.storage.local.get(NEOPPLY_SYNC_KEY)
        const trackingEnabled = await self.PadderApplicantProfile.isTrackingEnabled()
        const map = await getFormDocMap()
        for (const answer of profile.answers || []) {
          if (!answer || answer.corrected || (answer.kind && answer.kind !== 'text')) continue
          const draft = answer.fieldKey ? map[answer.fieldKey] : null
          if (draft && typeof draft.plaintext === 'string' && draft.plaintext.trim()) {
            answer.value = draft.plaintext
            answer.answer = draft.plaintext
            if (answer.source !== 'neopply') answer.source = 'doc'
          }
        }
        sendResponse({
          ok: true,
          profile,
          trackingEnabled,
          neopplySync: sync?.[NEOPPLY_SYNC_KEY] || null,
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

  if (msg?.type === 'SET_ANSWER_TRACKING') {
    void (async () => {
      try {
        const trackingEnabled = await self.PadderApplicantProfile.setTrackingEnabled(
          msg.enabled !== false,
        )
        sendResponse({ ok: true, trackingEnabled })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'PLAN_FORM_AUTOFILL') {
    void (async () => {
      try {
        const profile = await self.PadderApplicantProfile.readProfile()
        const plan = self.PadderApplicantProfile.planAutofill(profile, {
          texts: Array.isArray(msg.texts) ? msg.texts : [],
          choices: Array.isArray(msg.choices) ? msg.choices : [],
        })
        sendResponse({ ok: true, ...plan })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'GET_ANSWER_TRACKING') {
    void (async () => {
      try {
        const trackingEnabled = await self.PadderApplicantProfile.isTrackingEnabled()
        const profile = await self.PadderApplicantProfile.readProfile()
        sendResponse({ ok: true, trackingEnabled, profile })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'REMEMBER_APPLICANT_FIELDS') {
    void (async () => {
      try {
        const observations = Array.isArray(msg.fields) ? msg.fields : []
        const profile = await self.PadderApplicantProfile.rememberObservations(observations)
        sendResponse({ ok: true, profile })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'FORGET_APPLICANT_FACT') {
    void (async () => {
      try {
        const profile = await self.PadderApplicantProfile.forgetFact(
          msg.kind === 'answer' ? 'answer' : 'slot',
          typeof msg.key === 'string' ? msg.key : '',
        )
        sendResponse({ ok: true, profile })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'FORGET_APPLICANT_LABEL') {
    void (async () => {
      try {
        const profile = await self.PadderApplicantProfile.forgetAnswerLabel(
          typeof msg.label === 'string' ? msg.label : '',
        )
        sendResponse({ ok: true, profile })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'FORGET_APPLICANT_HISTORY') {
    void (async () => {
      try {
        if (typeof msg.answerId === 'string' && msg.answerId) {
          await self.PadderApplicantProfile.forgetFact('answer', msg.answerId)
        }
        const profile =
          typeof msg.slotKey === 'string' && msg.slotKey
            ? await self.PadderApplicantProfile.forgetFact('slot', msg.slotKey)
            : await self.PadderApplicantProfile.readProfile()
        sendResponse({ ok: true, profile })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'CLEAR_APPLICANT_HISTORY') {
    void (async () => {
      try {
        const profile = await self.PadderApplicantProfile.clearHistory(msg.from, msg.to)
        sendResponse({ ok: true, profile })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })()
    return true
  }

  if (msg?.type === 'CLEAR_APPLICANT_PROFILE') {
    void (async () => {
      try {
        const profile = await self.PadderApplicantProfile.clearProfile()
        sendResponse({ ok: true, profile })
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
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
          pageUrl:
            safeFormPageUrl(msg.pageUrl) ||
            safeFormPageUrl(sender?.tab?.url) ||
            safeFormPageUrl(prev.pageUrl) ||
            undefined,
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
        const label = typeof msg.label === 'string' ? msg.label : prev.label
        if (label && plaintext.trim()) {
          void self.PadderApplicantProfile.rememberObservations([
            {
              label,
              value: plaintext,
              hostname: hostname || '',
              source: /neopply/i.test(hostname || '') ? 'neopply' : 'fill',
              fieldKey,
              documentId:
                typeof msg.documentId === 'string' ? msg.documentId : prev.documentId || '',
              kind: 'text',
            },
          ])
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

  if (msg?.type === 'SUMMARIZE_FORM_TAB') {
    void (async () => {
      try {
        const session = await getJocumentSession()
        if (!session?.accessToken) {
          sendResponse({ ok: false, needsAuth: true, error: 'not signed in' })
          return
        }
        const hostname =
          typeof msg.hostname === 'string' && msg.hostname
            ? msg.hostname
            : typeof sender?.tab?.url === 'string'
              ? new URL(sender.tab.url).hostname
              : ''
        const pagePath =
          typeof msg.pagePath === 'string' && msg.pagePath ? msg.pagePath : '/'
        const context =
          msg.context && typeof msg.context === 'object' ? msg.context : {}
        const title = await summarizeFormTab(session, hostname, pagePath, context)
        sendResponse({ ok: Boolean(title), title: title || null })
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
          pageUrl:
            safeFormPageUrl(msg.pageUrl) || safeFormPageUrl(sender?.tab?.url),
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
          pageUrl:
            safeFormPageUrl(msg.pageUrl) ||
            safeFormPageUrl(sender?.tab?.url) ||
            safeFormPageUrl(prev.pageUrl),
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

  if (msg?.type === 'LIST_FORM_SOURCE_PAGES') {
    void (async () => {
      try {
        const documentId =
          typeof msg.documentId === 'string' ? msg.documentId : ''
        if (!documentId) {
          sendResponse({ ok: false, pages: [] })
          return
        }
        const map = await getFormDocMap()
        sendResponse({ ok: true, pages: listFormSourcePages(map, documentId) })
      } catch (err) {
        sendResponse({
          ok: false,
          pages: [],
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
    if (/jocument|padder/i.test(u.hostname)) return true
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
    displayName:
      typeof msg.displayName === 'string' && msg.displayName.trim()
        ? msg.displayName.trim()
        : null,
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

function emailLocalPart(email) {
  if (typeof email !== 'string') return ''
  const local = email.split('@')[0]?.trim() || ''
  return local
}

/** Account name for new comments: profile full name, else the email name. */
async function resolveSessionAuthor(session) {
  if (!session) return 'You'
  const stored = typeof session.displayName === 'string' ? session.displayName.trim() : ''
  if (stored && stored !== 'You' && stored !== 'User') return stored
  const local = emailLocalPart(session.email)
  let resolved = local
  if (session.userId && session.accessToken && session.supabaseUrl && session.anonKey) {
    try {
      const url = `${session.supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(
        session.userId,
      )}&select=full_name,email&limit=1`
      const res = await fetch(url, {
        headers: {
          apikey: session.anonKey,
          Authorization: `Bearer ${session.accessToken}`,
        },
        signal: AbortSignal.timeout(2000),
      })
      if (res.ok) {
        const json = await res.json().catch(() => null)
        const row = Array.isArray(json) ? json[0] : null
        const full = typeof row?.full_name === 'string' ? row.full_name.trim() : ''
        const fromEmail = emailLocalPart(row?.email) || local
        if (full || fromEmail) resolved = full || fromEmail
      }
    } catch {
      /* keep the email name */
    }
  }
  if (resolved && session.displayName !== resolved) {
    session.displayName = resolved
    try {
      await chrome.storage.local.set({ [JOCUMENT_SESSION_KEY]: session })
    } catch {
      /* the name still goes back on this response */
    }
  }
  return resolved || 'You'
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
        /jocument|padder/i.test(tab.title || '')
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

function formTabAiCacheKey(hostname, pagePath) {
  return formPageKey(hostname, pagePath)
}

async function cachedFormTabName(hostname, pagePath) {
  const data = await chrome.storage.local.get(FORM_TAB_AI_KEY)
  const all = data[FORM_TAB_AI_KEY]
  if (!all || typeof all !== 'object') return ''
  const hit = all[formTabAiCacheKey(hostname, pagePath)]
  const title = typeof hit?.title === 'string' ? hit.title.trim() : ''
  return title
}

async function storeFormTabName(hostname, pagePath, title, fingerprint) {
  const data = await chrome.storage.local.get(FORM_TAB_AI_KEY)
  const all =
    data[FORM_TAB_AI_KEY] && typeof data[FORM_TAB_AI_KEY] === 'object'
      ? { ...data[FORM_TAB_AI_KEY] }
      : {}
  all[formTabAiCacheKey(hostname, pagePath)] = {
    title,
    fingerprint,
    updatedAt: Date.now(),
  }
  await chrome.storage.local.set({ [FORM_TAB_AI_KEY]: all })
}

function formTabFingerprint(context) {
  const questions = Array.isArray(context?.questions) ? context.questions.join('|') : ''
  return [
    context?.path || '',
    context?.documentTitle || '',
    context?.heading || '',
    String(context?.intro || '').slice(0, 400),
    questions.slice(0, 400),
  ].join('\n')
}

async function requestFormTabSummary(session, context) {
  const localOrigin = await findReachableLocalOrigin()
  if (localOrigin) {
    try {
      const res = await fetch(`${localOrigin}/api/suggest-form-tab`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ context }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.ok && typeof json.title === 'string' && json.title) return json.title
    } catch {
      /* fall through to the deployed function */
    }
  }
  const res = await fetch(`${session.supabaseUrl}/functions/v1/suggest-form-tab`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: session.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
    },
    body: JSON.stringify({ context }),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) return ''
  return typeof json.title === 'string' ? json.title : ''
}

async function renameFormPageTab(session, hostname, pagePath, tabLabel) {
  const map = await getFormDocMap()
  const pageKey = formPageKey(hostname, pagePath)
  const pKey = pageMapKey(pageKey)
  const pageEntry = map[pKey]
  if (!pageEntry || typeof pageEntry !== 'object') return
  map[pKey] = { ...pageEntry, title: tabLabel, updatedAt: Date.now() }
  await setFormDocMap(map)
  const documentId = typeof pageEntry.documentId === 'string' ? pageEntry.documentId : ''
  const tabId = typeof pageEntry.tabId === 'string' ? pageEntry.tabId : ''
  if (!documentId || !tabId) return
  const row = await fetchDocumentRow(session, documentId)
  const workspace = parseFormWorkspace(row?.workspace_json)
  if (!workspace) return
  const tabs = workspace.tabs.map((t) =>
    t.id === tabId ? { ...t, label: tabLabel } : t,
  )
  const tabBodies = { ...workspace.tabBodies }
  const sourceUrl = formSourceUrl(hostname, pagePath, pageEntry.pageUrl)
  if (sourceUrl && tabBodies[tabId]) {
    tabBodies[tabId] = withFormSourceLine(tabBodies[tabId], tabLabel, sourceUrl)
  }
  await syncDocumentWorkspaceJson(
    session,
    documentId,
    buildFormWorkspacePayload(tabs, workspace.activeId, tabBodies, {
      keepBodies: true,
      markFormSync: true,
    }),
  )
}

async function summarizeFormTab(session, hostname, pagePath, context) {
  const fingerprint = formTabFingerprint(context)
  const data = await chrome.storage.local.get(FORM_TAB_AI_KEY)
  const all = data[FORM_TAB_AI_KEY]
  const hit = all && typeof all === 'object' ? all[formTabAiCacheKey(hostname, pagePath)] : null
  if (hit && hit.fingerprint === fingerprint && typeof hit.title === 'string' && hit.title) {
    return hit.title
  }
  const raw = await requestFormTabSummary(session, context)
  const title =
    typeof sanitizeFormTabTitle === 'function' ? sanitizeFormTabTitle(raw) : String(raw || '').trim()
  if (!title) return ''
  await storeFormTabName(hostname, pagePath, title, fingerprint)
  try {
    await renameFormPageTab(session, hostname, pagePath, title)
  } catch {
    /* tab may not exist yet; the next sync uses the cached name */
  }
  return title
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
  // Full question text becomes the ## heading. A 60-character cut was
  // chopping prompts mid-sentence (and leaving the rest as "Answer").
  return (t || 'Field').slice(0, 1000)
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

/** http(s) page that is not this app's document editor. */
function safeFormPageUrl(raw) {
  if (typeof raw !== 'string') return null
  let u
  try {
    u = new URL(raw.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (/\/document\/[0-9a-f-]{8,}/i.test(u.pathname)) return null
  u.hash = ''
  return u.toString()
}

/** Prefer the live page URL. Otherwise rebuild a Google Form link from the path. */
function formSourceUrl(hostname, pagePath, pageUrl) {
  const direct = safeFormPageUrl(pageUrl)
  if (direct) return direct
  const host = String(hostname || '')
    .trim()
    .toLowerCase()
  if (!host || !/^[a-z0-9.-]+$/.test(host)) return null
  if (host === 'localhost' || host === '127.0.0.1') return null
  let path = normalizePagePath(pagePath || '/')
  if (/^\/forms\/d\/e\/[^/]+$/i.test(path)) path = `${path}/viewform`
  else if (/^\/forms\/d\/[^/]+$/i.test(path)) path = `${path}/edit`
  if (!path.startsWith('/')) path = `/${path}`
  return `https://${host}${path}`
}

function withFormTab(tab, sourceUrl, label) {
  const id = tab && typeof tab.id === 'string' ? tab.id : ''
  const next = {
    id,
    label:
      (typeof label === 'string' && label) ||
      (typeof tab?.label === 'string' && tab.label) ||
      'Page',
  }
  const url = safeFormPageUrl(sourceUrl) || safeFormPageUrl(tab?.sourceUrl)
  if (url) next.sourceUrl = url
  return next
}

const FORM_PULLED_FROM_PREFIX = 'Form pulled from:'

function formSourceDisplay(label, url) {
  const name = String(label || '').trim()
  if (
    name &&
    !/^form · /i.test(name) &&
    !/^tab \d+$/i.test(name) &&
    !/^(page|google form)$/i.test(name)
  ) {
    return name
  }
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return url
  }
}

function inlinePlain(item) {
  if (!item || typeof item !== 'object') return ''
  if (item.type === 'run') return runPlainText(item)
  if (item.type === 'hyperlink' && Array.isArray(item.children)) {
    return item.children.map((child) => inlinePlain(child)).join('')
  }
  return ''
}

/** First paragraph of a form section: "Form pulled from: {title}" linking back. */
function formPulledFromParagraph(label, url) {
  const display = formSourceDisplay(label, url)
  const font = { fontSize: 22, fontFamily: { ascii: 'Arial', hAnsi: 'Arial' } }
  return {
    type: 'paragraph',
    paraId: 'FORMSRCE',
    formatting: {
      spaceBefore: 0,
      spaceAfter: 200,
      lineSpacing: 360,
      lineSpacingRule: 'auto',
      spacingExplicit: { before: true, after: true },
    },
    content: [
      {
        type: 'run',
        formatting: { ...font, bold: true, boldCs: true },
        content: [{ type: 'text', text: `${FORM_PULLED_FROM_PREFIX} ` }],
      },
      {
        type: 'hyperlink',
        href: url,
        tooltip: url,
        children: [
          {
            type: 'run',
            formatting: font,
            content: [{ type: 'text', text: display }],
          },
        ],
      },
    ],
  }
}

function withFormSourceLine(body, label, url) {
  if (!url || !body || typeof body !== 'object') return body
  const content = Array.isArray(body.content) ? [...body.content] : []
  const para = formPulledFromParagraph(label, url)
  const first = content[0]
  const existing =
    first && first.type === 'paragraph' && Array.isArray(first.content)
      ? first.content.map((item) => inlinePlain(item)).join('').trim().toLowerCase()
      : ''
  if (existing.startsWith(FORM_PULLED_FROM_PREFIX.toLowerCase())) content[0] = para
  else content.unshift(para)
  const next = { ...body, content }
  next.plainFallback = plainTextFromEigenBody(next)
  return next
}

function stampTabSource(tabs, tabId, sourceUrl) {
  return (Array.isArray(tabs) ? tabs : []).map((t) =>
    withFormTab(t, t && t.id === tabId ? sourceUrl || t.sourceUrl : t?.sourceUrl),
  )
}

/** Pages the extension has already linked to this document, for the editor toolbar. */
function listFormSourcePages(map, documentId) {
  /** @type {{ tabId: string, label: string, url: string }[]} */
  const pages = []
  const seen = new Set()
  const entries = Object.entries(map || {})
  const ordered = [
    ...entries.filter(([key]) => key.startsWith('__page__')),
    ...entries.filter(([key]) => !key.startsWith('__')),
  ]
  for (const [, val] of ordered) {
    if (!val || typeof val !== 'object') continue
    if (val.documentId !== documentId) continue
    const tabId = typeof val.tabId === 'string' ? val.tabId : ''
    if (!tabId || seen.has(tabId)) continue
    const url = formSourceUrl(val.hostname, val.pagePath, val.pageUrl)
    if (!url) continue
    seen.add(tabId)
    const label =
      (typeof val.title === 'string' && val.title) ||
      (typeof val.pageTitle === 'string' && cleanPageTitle(val.pageTitle)) ||
      'Form'
    pages.push({ tabId, label, url })
  }
  return pages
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
      keep.push(withFormTab(t, t.sourceUrl, tabLabel || t.label || 'Page'))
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
    keep.push(withFormTab(t, t.sourceUrl, label || 'Page'))
  }

  if (!keep.some((t) => t.id === canonicalTabId)) {
    keep.push(withFormTab({ id: canonicalTabId, sourceUrl: null }, null, tabLabel || 'Page'))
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
      formatting: {
        spaceBefore: 0,
        spaceAfter: 0,
        lineSpacing: 360,
        lineSpacingRule: 'auto',
        spacingExplicit: { before: true, after: true },
        ...(heading ? { styleId: 'Heading2' } : {}),
      },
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
    return para
  })
  return { content, plainFallback: normalized }
}

/** Keep reply objects that have text. Accepts an array or a JSON attribute string. */
function sanitizeFormReplies(raw) {
  let list = []
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return []
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) list = parsed
    } catch {
      return []
    }
  } else if (Array.isArray(raw)) {
    list = raw
  } else {
    return []
  }
  const out = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const text = typeof item.text === 'string' ? item.text.trim() : ''
    if (!text) continue
    const author = typeof item.author === 'string' ? item.author.trim() : ''
    out.push({
      id: typeof item.id === 'string' && item.id ? item.id : `r-${out.length + 1}`,
      text,
      ...(author ? { author } : {}),
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : null,
    })
  }
  return out
}

/** @param {unknown} raw */
function normalizeFormComments(raw) {
  if (!Array.isArray(raw)) return null
  const out = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const text = typeof item.text === 'string' ? item.text.trim() : ''
    if (!text) continue
    const author = typeof item.author === 'string' ? item.author.trim() : ''
    const replies = sanitizeFormReplies(item.replies)
    out.push({
      id: typeof item.id === 'string' ? item.id : `c-${out.length + 1}`,
      text,
      quote: typeof item.quote === 'string' ? item.quote : '',
      resolved: Boolean(item.resolved),
      updatedAt:
        typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
      ...(author ? { author } : {}),
      ...(replies.length ? { replies } : {}),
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

function hyperlinkPlainText(link) {
  const children = Array.isArray(link?.children) ? link.children : []
  return children
    .map((child) => (child && child.type === 'run' ? runPlainText(child) : ''))
    .join('')
}

function paragraphTextSegments(para) {
  const items = Array.isArray(para?.content) ? para.content : []
  const segments = []
  let pos = 0
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    if (item.type === 'commentRangeStart' || item.type === 'commentRangeEnd') continue
    if (item.type === 'run') {
      const text = runPlainText(item)
      if (!text) continue
      const formatting =
        item.formatting && typeof item.formatting === 'object' ? { ...item.formatting } : {}
      segments.push({ start: pos, end: pos + text.length, kind: 'run', formatting, text })
      pos += text.length
    } else if (item.type === 'hyperlink') {
      const text = hyperlinkPlainText(item)
      if (!text) continue
      segments.push({ start: pos, end: pos + text.length, kind: 'link', link: item, text })
      pos += text.length
    }
  }
  return { text: segments.map((s) => s.text).join(''), segments }
}

function quoteSlotsInParagraphs(paragraphs, quote) {
  const slots = []
  if (!quote) return slots
  for (let para = 0; para < paragraphs.length; para++) {
    const text = paragraphs[para] || ''
    let from = 0
    while (from < text.length) {
      const index = text.indexOf(quote, from)
      if (index < 0) break
      slots.push({ para, start: index, end: index + quote.length })
      from = index + quote.length
    }
  }
  return slots
}

function rangesByParagraph(paragraphs, threads) {
  const groups = new Map()
  for (const thread of threads) {
    const quote = String(thread?.quote || '')
    if (!quote) continue
    const list = groups.get(quote) || []
    list.push(thread)
    groups.set(quote, list)
  }
  const byPara = new Map()
  for (const [quote, group] of groups) {
    const slots = quoteSlotsInParagraphs(paragraphs, quote)
    if (slots.length === 0) continue
    group.forEach((thread, i) => {
      const slot = slots[Math.min(i, slots.length - 1)]
      const list = byPara.get(slot.para) || []
      list.push({ start: slot.start, end: slot.end, thread })
      byPara.set(slot.para, list)
    })
  }
  return byPara
}

function rebuildParagraphContent(text, segments, ranges) {
  const live = ranges.filter((r) => r.end > r.start && r.start >= 0 && r.end <= text.length)
  const points = new Set([0, text.length])
  for (const r of live) {
    points.add(r.start)
    points.add(r.end)
  }
  for (const seg of segments) {
    points.add(seg.start)
    points.add(seg.end)
  }
  const bounds = [...points].filter((n) => n >= 0 && n <= text.length).sort((a, b) => a - b)
  const items = []
  for (let i = 0; i < bounds.length; i++) {
    const at = bounds[i]
    const ending = live
      .filter((r) => r.end === at)
      .sort((a, b) => b.start - a.start || b.id - a.id)
    for (const r of ending) items.push({ type: 'commentRangeEnd', id: r.id })
    const starting = live
      .filter((r) => r.start === at)
      .sort((a, b) => a.start - b.start || b.end - a.end || a.id - b.id)
    for (const r of starting) items.push({ type: 'commentRangeStart', id: r.id })
    const next = bounds[i + 1]
    if (next == null || next <= at) continue
    const seg = segments.find((s) => s.start <= at && next <= s.end)
    if (seg?.kind === 'link' && seg.link && seg.start === at && seg.end === next) {
      items.push(seg.link)
      continue
    }
    items.push({
      type: 'run',
      formatting: seg?.formatting ? { ...seg.formatting } : {},
      content: [{ type: 'text', text: text.slice(at, next) }],
    })
  }
  return items
}

/**
 * Attach form TipTap comments onto EigenPal body (comments[] + range markers)
 * so DocxEditorApp can show them. Replies use parentId and share the root
 * highlight. Several threads may quote the same span.
 * Keep in sync with src/lib/formDocBody.ts.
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
  const placeable = []
  let nextId = 1

  for (const thread of threads) {
    const text = String(thread?.text || '').trim()
    if (!text) continue
    const id = nextId++
    const quote = String(thread?.quote || '')
    const threadAuthor = storedCommentAuthor(thread?.author, author)
    comments.push({
      id,
      author: threadAuthor,
      date:
        typeof thread.updatedAt === 'string' && thread.updatedAt
          ? thread.updatedAt
          : new Date().toISOString(),
      done: Boolean(thread.resolved),
      content: [eigenCommentParagraph(text)],
    })
    if (quote) placeable.push({ id, quote })
    for (const reply of sanitizeFormReplies(thread.replies)) {
      const replyId = nextId++
      comments.push({
        id: replyId,
        parentId: id,
        author: storedCommentAuthor(reply.author, threadAuthor),
        date: reply.createdAt || new Date().toISOString(),
        content: [eigenCommentParagraph(reply.text)],
      })
    }
  }

  const plains = []
  const segs = []
  const paraIndexes = []
  for (let pi = 0; pi < content.length; pi++) {
    const para = content[pi]
    if (!para || para.type !== 'paragraph') continue
    const parsed = paragraphTextSegments(para)
    plains.push(parsed.text)
    segs.push(parsed.segments)
    paraIndexes.push(pi)
  }

  const byPara = rangesByParagraph(plains, placeable)
  for (const [localIdx, ranges] of byPara) {
    const pi = paraIndexes[localIdx]
    if (pi == null) continue
    const para = content[pi]
    if (!para) continue
    para.content = rebuildParagraphContent(
      plains[localIdx] || '',
      segs[localIdx] || [],
      ranges.map((r) => ({ id: r.thread.id, start: r.start, end: r.end })),
    )
    content[pi] = para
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

/** "You" is a placeholder. Keep a real name, otherwise use the signed-in account. */
function storedCommentAuthor(raw, fallback) {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (name && name !== 'You') return name
  const account = typeof fallback === 'string' ? fallback.trim() : ''
  if (account) return account
  return name || 'You'
}

/** Restore run formatting that sync v3 packed into body._styles. Does not mutate body. */
function withExpandedRunStyles(body) {
  if (!body || typeof body !== 'object' || body._syncV !== 3) return body
  const styles = body._styles
  if (!styles || typeof styles !== 'object') return body
  let cloned
  try {
    cloned = structuredClone(body)
  } catch {
    return body
  }
  delete cloned._styles
  delete cloned._syncV
  const walk = (nodes) => {
    if (!Array.isArray(nodes)) return
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue
      if (node.type === 'run' && typeof node.styleId === 'string' && styles[node.styleId]) {
        const prev =
          node.formatting && typeof node.formatting === 'object' ? node.formatting : {}
        node.formatting = { ...styles[node.styleId], ...prev }
        delete node.styleId
      }
      if (Array.isArray(node.content)) walk(node.content)
      if (Array.isArray(node.children)) walk(node.children)
    }
  }
  walk(cloned.content)
  return cloned
}

function paragraphIsFormHeading(block, items) {
  const styleId = block?.formatting?.styleId
  if (typeof styleId === 'string' && /^Heading\d/i.test(styleId)) return true
  return items.some(
    (it) => it?.formatting?.bold && (it.formatting.fontSize || 0) >= 28,
  )
}

function plainTextFromEigenBody(body) {
  if (!body || typeof body !== 'object') return ''
  body = withExpandedRunStyles(body)
  const content = Array.isArray(body.content) ? body.content : []
  if (content.length === 0 && typeof body.plainFallback === 'string') {
    return body.plainFallback
  }
  const lines = []
  for (const block of content) {
    if (!block || typeof block !== 'object' || block.type !== 'paragraph') continue
    const items = Array.isArray(block.content) ? block.content : []
    let line = ''
    for (const item of items) line += inlinePlain(item)
    const isHeading = paragraphIsFormHeading(block, items)
    if (isHeading && line && !line.startsWith('## ')) lines.push(`## ${line}`)
    else lines.push(line)
  }
  return lines.join('\n').replace(/\n+$/, '')
}

function collectCommentQuotes(body) {
  const quotes = new Map()
  const content = Array.isArray(body?.content) ? body.content : []
  for (const block of content) {
    if (!block || block.type !== 'paragraph' || !Array.isArray(block.content)) continue
    const open = []
    const buf = new Map()
    for (const item of block.content) {
      if (!item || typeof item !== 'object') continue
      if (item.type === 'commentRangeStart' && typeof item.id === 'number') {
        if (!buf.has(item.id)) buf.set(item.id, '')
        open.push(item.id)
      } else if (item.type === 'commentRangeEnd' && typeof item.id === 'number') {
        if (buf.has(item.id)) quotes.set(item.id, buf.get(item.id) || '')
        const idx = open.lastIndexOf(item.id)
        if (idx >= 0) open.splice(idx, 1)
      } else if (open.length > 0) {
        const text =
          item.type === 'run'
            ? runPlainText(item)
            : item.type === 'hyperlink'
              ? hyperlinkPlainText(item)
              : ''
        if (!text) continue
        for (const id of open) buf.set(id, (buf.get(id) || '') + text)
      }
    }
  }
  return quotes
}

function extractFormCommentsFromEigenBody(body) {
  const comments = Array.isArray(body?.comments) ? body.comments : []
  if (comments.length === 0) return []
  const quotes = collectCommentQuotes(body)
  const nodes = []
  for (const c of comments) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'number') continue
    const text = eigenCommentPlainText(c)
    if (!text) continue
    nodes.push({
      eigenId: c.id,
      parentEigenId: typeof c.parentId === 'number' ? c.parentId : null,
      text,
      author: typeof c.author === 'string' ? c.author.trim() : '',
      date: typeof c.date === 'string' ? c.date : null,
      done: Boolean(c.done),
    })
  }
  const ids = new Set(nodes.map((n) => n.eigenId))
  const tops = nodes.filter((n) => n.parentEigenId == null || !ids.has(n.parentEigenId))
  const replyNodes = nodes.filter((n) => n.parentEigenId != null && ids.has(n.parentEigenId))
  return tops.map((t) => {
    const replies = replyNodes
      .filter((r) => r.parentEigenId === t.eigenId)
      .map((r) => ({
        id: `eigen-${r.eigenId}`,
        text: r.text,
        ...(r.author ? { author: r.author } : {}),
        createdAt: r.date,
      }))
    return {
      id: `eigen-${t.eigenId}`,
      text: t.text,
      quote: quotes.get(t.eigenId) || '',
      resolved: t.done,
      updatedAt: t.date,
      ...(t.author ? { author: t.author } : {}),
      ...(replies.length ? { replies } : {}),
    }
  })
}

function formThreadsFromBody(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  return extractFormCommentsFromEigenBody(raw)
}

function dedupeFormThreads(threads) {
  const out = []
  for (const thread of threads) {
    if (!thread || !thread.text) continue
    const idx = out.findIndex((t) => t.quote === thread.quote && t.text === thread.text)
    if (idx < 0) {
      out.push(thread)
      continue
    }
    const cur = out[idx]
    const curN = Array.isArray(cur.replies) ? cur.replies.length : 0
    const nextN = Array.isArray(thread.replies) ? thread.replies.length : 0
    if (nextN > curN) out[idx] = { ...cur, replies: thread.replies }
    if (
      (!out[idx].author || out[idx].author === 'You') &&
      thread.author &&
      thread.author !== 'You'
    ) {
      out[idx] = { ...out[idx], author: thread.author }
    }
  }
  return out
}

/** Quote must appear in this field. Unquoted threads are not copied onto every field. */
function threadsForFieldText(threads, texts) {
  const haystacks = (Array.isArray(texts) ? texts : []).filter(
    (s) => typeof s === 'string' && s.trim(),
  )
  return (Array.isArray(threads) ? threads : []).filter((t) => {
    const quote = String(t?.quote || '').trim()
    const text = String(t?.text || '').trim()
    if (!text || !quote) return false
    return haystacks.some((h) => h.includes(quote))
  })
}

function mergeFormThreads(local, remote) {
  const out = Array.isArray(local) ? local.map((t) => ({ ...t })) : []
  for (const thread of remote || []) {
    if (!thread?.text || !thread?.quote) continue
    const idx = out.findIndex((t) => t.quote === thread.quote && t.text === thread.text)
    if (idx < 0) {
      out.push(thread)
      continue
    }
    const cur = out[idx]
    const curN = Array.isArray(cur.replies) ? cur.replies.length : 0
    const nextN = Array.isArray(thread.replies) ? thread.replies.length : 0
    const author =
      !cur.author || cur.author === 'You' ? thread.author || cur.author : cur.author
    out[idx] = {
      ...cur,
      ...(author ? { author } : {}),
      replies: nextN > curN ? thread.replies : cur.replies,
    }
  }
  return out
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
      // Empty line is an empty paragraph. A lone <br> becomes an extra line
      // when TipTap opens the field again.
      return escaped ? `<p>${escaped}</p>` : '<p></p>'
    })
    .join('')
}

function decodeHtmlText(s) {
  return String(s)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function tokenizeHtml(html) {
  const out = []
  const re = /<[^>]+>/g
  let last = 0
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m.index > last) out.push({ kind: 'text', text: decodeHtmlText(html.slice(last, m.index)) })
    out.push({ kind: 'tag', html: m[0] })
    last = m.index + m[0].length
  }
  if (last < html.length) out.push({ kind: 'text', text: decodeHtmlText(html.slice(last)) })
  return out
}

function textOfHtml(html) {
  return tokenizeHtml(html)
    .filter((p) => p.kind === 'text')
    .map((p) => p.text)
    .join('')
}

function stripFormCommentMarks(html) {
  const pieces = tokenizeHtml(html)
  const out = []
  const stack = []
  for (const piece of pieces) {
    if (piece.kind === 'tag' && /^<span\b/i.test(piece.html)) {
      if (/data-doc-comment-id\s*=/i.test(piece.html)) {
        stack.push('comment')
        continue
      }
      stack.push('other')
      out.push(piece.html)
      continue
    }
    if (piece.kind === 'tag' && /^<\/span>/i.test(piece.html)) {
      const kind = stack.pop()
      if (kind === 'comment') continue
      out.push(piece.html)
      continue
    }
    out.push(piece.kind === 'tag' ? piece.html : escapeHtmlText(piece.text))
  }
  return out.join('')
}

function commentSpanOpen(thread) {
  const replies = sanitizeFormReplies(thread.replies)
  const attrs = [
    `data-doc-comment-id="${escapeHtmlText(String(thread.id))}"`,
    `data-doc-comment-text="${escapeHtmlText(String(thread.text || ''))}"`,
  ]
  if (thread.author) attrs.push(`data-doc-comment-author="${escapeHtmlText(thread.author)}"`)
  if (thread.resolved) attrs.push('data-doc-comment-resolved="true"')
  if (thread.updatedAt) {
    attrs.push(`data-doc-comment-updated="${escapeHtmlText(String(thread.updatedAt))}"`)
  }
  if (replies.length) {
    attrs.push(`data-doc-comment-replies="${escapeHtmlText(JSON.stringify(replies))}"`)
  }
  attrs.push(
    `class="docs-comment-range${thread.resolved ? ' docs-comment-range--resolved' : ''}"`,
  )
  return `<span ${attrs.join(' ')}>`
}

function wrapInnerWithRanges(innerHtml, ranges) {
  const pieces = tokenizeHtml(innerHtml)
  const out = []
  let plainPos = 0
  let openKey = ''
  const closeAll = () => {
    if (!openKey) return
    const count = openKey.split('\0').length
    for (let i = 0; i < count; i++) out.push('</span>')
    openKey = ''
  }
  const covering = (index) =>
    ranges
      .filter((r) => r.start <= index && index < r.end)
      .sort(
        (a, b) =>
          a.start - b.start ||
          b.end - a.end ||
          String(a.thread.id).localeCompare(String(b.thread.id)),
      )
  for (const piece of pieces) {
    if (piece.kind === 'tag') {
      out.push(piece.html)
      continue
    }
    for (let i = 0; i < piece.text.length; i++) {
      const active = covering(plainPos)
      const key = active.map((r) => r.thread.id).join('\0')
      if (key !== openKey) {
        closeAll()
        for (const r of active) out.push(commentSpanOpen(r.thread))
        openKey = key
      }
      out.push(escapeHtmlText(piece.text[i] || ''))
      plainPos++
    }
  }
  closeAll()
  return out.join('')
}

function applyFormCommentsToHtml(html, threads) {
  const source = stripFormCommentMarks(String(html || ''))
  const usable = (Array.isArray(threads) ? threads : []).filter(
    (t) => String(t?.text || '').trim() && String(t?.quote || ''),
  )
  if (usable.length === 0) return source
  const paras = []
  const re = /(<p\b[^>]*>)([\s\S]*?)(<\/p>)/gi
  for (let m = re.exec(source); m; m = re.exec(source)) {
    paras.push({ open: m[1] || '', inner: m[2] || '', close: m[3] || '' })
  }
  if (paras.length === 0) {
    const ranges = rangesByParagraph([textOfHtml(source)], usable).get(0) || []
    return wrapInnerWithRanges(source, ranges)
  }
  const byPara = rangesByParagraph(
    paras.map((p) => textOfHtml(p.inner)),
    usable,
  )
  let out = ''
  let last = 0
  let i = 0
  re.lastIndex = 0
  for (let m = re.exec(source); m; m = re.exec(source)) {
    out += source.slice(last, m.index)
    out += (m[1] || '') + wrapInnerWithRanges(m[2] || '', byPara.get(i) || []) + (m[3] || '')
    last = m.index + m[0].length
    i++
  }
  out += source.slice(last)
  return out
}

/**
 * Latest per-field text from the cloud document for this page.
 * Used to fill the form itself, without opening the extension editor.
 * Empty sections are omitted so a missing heading can't wipe a filled box.
 */
async function pullFormPageDrafts(pagePrefix) {
  /** @type {Record<string, string>} */
  const drafts = {}
  if (!pagePrefix) return { ok: true, drafts }
  const map = await getFormDocMap()
  const session = await getJocumentSession()
  if (!session?.accessToken) return { ok: true, drafts, needsAuth: true }

  /** @type {Map<string, { documentId: string, tabId: string, fields: { key: string, label: string, entry: Record<string, unknown> }[] }>} */
  const groups = new Map()
  for (const [key, val] of Object.entries(map)) {
    if (!key.startsWith(pagePrefix) || key.startsWith('__')) continue
    if (!val || typeof val !== 'object') continue
    const documentId = typeof val.documentId === 'string' ? val.documentId : ''
    const tabId = typeof val.tabId === 'string' ? val.tabId : ''
    if (!documentId || !tabId) continue
    const gkey = `${documentId}|${tabId}`
    if (!groups.has(gkey)) groups.set(gkey, { documentId, tabId, fields: [] })
    groups.get(gkey).fields.push({
      key,
      label: typeof val.label === 'string' ? val.label : '',
      entry: val,
    })
  }

  let changed = false
  for (const group of groups.values()) {
    const row = await fetchDocumentRow(session, group.documentId)
    const workspace = parseFormWorkspace(row?.workspace_json)
    const tabBody =
      workspace?.tabBodies && workspace.tabBodies[group.tabId]
        ? workspace.tabBodies[group.tabId]
        : null
    const multiTab = Boolean(workspace?.tabs && workspace.tabs.length > 1)
    const body =
      tabBody || (!multiTab && row?.doc_body_json ? row.doc_body_json : null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) continue
    const pagePlain = plainTextFromEigenBody(body)
    for (const field of group.fields) {
      if (!field.label) continue
      const sectionPlain = extractFormSectionPlain(pagePlain, field.label)
      if (typeof sectionPlain !== 'string' || !sectionPlain.trim()) continue
      drafts[field.key] = sectionPlain
      if (field.entry.plaintext !== sectionPlain) {
        map[field.key] = {
          ...field.entry,
          plaintext: sectionPlain,
          html: plainTextToFormHtml(sectionPlain),
          updatedAt: Date.now(),
        }
        changed = true
      }
    }
  }
  if (changed) await setFormDocMap(map)
  return { ok: true, drafts }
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
    tabs.push(withFormTab(t))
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
  { map, fieldKey, hostname, label, pagePath, pageTitle, fieldIndex, pageUrl },
) {
  const fieldEntry = map[fieldKey] || {}
  const sourceUrl = formSourceUrl(
    hostname,
    pagePath,
    pageUrl || fieldEntry.pageUrl,
  )
  const hostKey = hostMapKey(hostname)
  const hostEntry = map[hostKey] || {}
  const title = formHostTitle(hostname)
  const pageKey = formPageKey(hostname, pagePath)
  const pKey = pageMapKey(pageKey)
  const pageEntry = map[pKey] || {}
  const tabId = pageTabId(pageKey)
  const cachedTab = await cachedFormTabName(hostname, pagePath)
  const tabLabel = cachedTab || formPageTabLabel(pageTitle, pagePath, hostname)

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

  tabs = stampTabSource(tabs, tabId, sourceUrl)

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
    ...(sourceUrl ? { pageUrl: sourceUrl } : {}),
    updatedAt: Date.now(),
  }
  map[fieldKey] = {
    ...fieldEntry,
    documentId,
    tabId,
    pageKey,
    pagePath,
    pageTitle,
    ...(sourceUrl ? { pageUrl: sourceUrl } : {}),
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

  const row = await fetchDocumentRow(session, documentId)
  const workspace = parseFormWorkspace(row?.workspace_json)
  const docBody =
    row?.doc_body_json && typeof row.doc_body_json === 'object'
      ? row.doc_body_json
      : null

  let tabs = workspace ? [...workspace.tabs] : []
  /** @type {Record<string, unknown>} */
  let tabBodies = workspace ? { ...workspace.tabBodies } : {}

  // Comments made in the doc live on the page body, not on each field draft.
  // Fold them back onto the matching section before this rebuild, or the next
  // sync drops them.
  const existingRaw =
    tabBodies[tabId] &&
    typeof tabBodies[tabId] === 'object' &&
    !Array.isArray(tabBodies[tabId])
      ? tabBodies[tabId]
      : tabs.length <= 1
        ? docBody
        : null
  if (existingRaw && typeof existingRaw === 'object' && !Array.isArray(existingRaw)) {
    const pagePlain = plainTextFromEigenBody(existingRaw)
    const existingThreads = dedupeFormThreads([
      ...formThreadsFromBody(existingRaw),
      ...(docBody && docBody !== existingRaw ? formThreadsFromBody(docBody) : []),
    ])
    const claimed = new Set()
    for (const section of sections) {
      const fromCloud = extractFormSectionPlain(pagePlain, section.label)
      if (
        !String(section.text || '').trim() &&
        typeof fromCloud === 'string' &&
        fromCloud.trim()
      ) {
        section.text = fromCloud
      }
      const mine = []
      for (const thread of existingThreads) {
        const key = `${thread.quote}\n${thread.text}`
        if (claimed.has(key)) continue
        if (!threadsForFieldText([thread], [section.text, fromCloud]).length) continue
        mine.push(thread)
        claimed.add(key)
      }
      section.comments = mergeFormThreads(section.comments, mine)
    }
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
    const author = await resolveSessionAuthor(session)
    body = attachFormCommentsToBody(body, normalized, author || 'You')
  }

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
  const pageEntry = map[pageMapKey(pageKey)] || {}
  const sourceUrl = formSourceUrl(
    pageEntry.hostname,
    pageEntry.pagePath,
    pageEntry.pageUrl,
  )
  if (sourceUrl) body = withFormSourceLine(body, tabLabel, sourceUrl)
  tabBodies[tabId] = body

  tabs = stampTabSource(tabs, tabId, sourceUrl)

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
