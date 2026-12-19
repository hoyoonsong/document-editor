const els = {
  signedOutCard: document.getElementById('signedOutCard'),
  signedInBody: document.getElementById('signedInBody'),
  avatarBtn: document.getElementById('avatarBtn'),
  accountMenu: document.getElementById('accountMenu'),
  menuName: document.getElementById('menuName'),
  menuEmail: document.getElementById('menuEmail'),
  signInBtn: document.getElementById('signInBtn'),
  menuSignOutBtn: document.getElementById('menuSignOutBtn'),
  menuDashboardBtn: document.getElementById('menuDashboardBtn'),
  menuSettingsBtn: document.getElementById('menuSettingsBtn'),
  manageSubBtn: document.getElementById('manageSubBtn'),
  planLabel: document.getElementById('planLabel'),
  usageAutofillLabel: document.getElementById('usageAutofillLabel'),
  usageAgentLabel: document.getElementById('usageAgentLabel'),
  usageAutofillBar: document.getElementById('usageAutofillBar'),
  usageAgentBar: document.getElementById('usageAgentBar'),
  usageStatus: document.getElementById('usageStatus'),
  siteHost: document.getElementById('siteHost'),
  siteStatus: document.getElementById('siteStatus'),
  siteEnabledToggle: document.getElementById('siteEnabledToggle'),
  copilotStatusEl: document.getElementById('copilotStatus'),
  autofillBtn: document.getElementById('autofillBtn'),
  clearAutofillBtn: document.getElementById('clearAutofillBtn'),
  saveDetailsBtn: document.getElementById('saveDetailsBtn'),
  autofillStatus: document.getElementById('autofillStatus'),
  saveDetailsStatus: document.getElementById('saveDetailsStatus'),
  aiReportBtn: document.getElementById('aiReportBtn'),
  reportStatus: document.getElementById('reportStatus'),
  appOriginInput: document.getElementById('appOriginInput'),
  saveOriginBtn: document.getElementById('saveOriginBtn'),
  originMsg: document.getElementById('originMsg'),
  tabSettings: document.getElementById('tabSettings'),
  tabSaved: document.getElementById('tabSaved'),
  panelSettings: document.getElementById('panelSettings'),
  panelSaved: document.getElementById('panelSaved'),
  trackingToggle: document.getElementById('trackingToggle'),
  refreshSavedBtn: document.getElementById('refreshSavedBtn'),
  clearAllSavedBtn: document.getElementById('clearAllSavedBtn'),
  savedSearchInput: document.getElementById('savedSearchInput'),
  savedList: document.getElementById('savedList'),
  savedEmpty: document.getElementById('savedEmpty'),
  savedStatus: document.getElementById('savedStatus'),
}

let accountMenuOpen = false
let currentAppOrigin = 'http://localhost:5176'
let currentHostname = ''
let activeTab = 'settings'
let savedLoaded = false
/** @type {Array<Record<string, unknown>>} */
let cachedSavedItems = []
let cachedTrackingEnabled = true
let currentReportDocumentId = null

function historyTime(ts) {
  if (!Number(ts)) return '—'
  try {
    return new Date(Number(ts)).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    })
  } catch {
    return '—'
  }
}

function historyDayLabel(ts) {
  if (!Number(ts)) return 'Earlier'
  const date = new Date(Number(ts))
  const today = new Date()
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  if (dayStart === start) return 'Today'
  if (dayStart === start - 86400000) return 'Yesterday'
  return date.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function historyDayBounds(ts) {
  if (!Number(ts)) return { from: 0, to: 1 }
  const date = new Date(Number(ts))
  const from = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const to = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
  return { from, to }
}

function formatRelative(ts) {
  const sec = Math.round((Date.now() - ts) / 1000)
  if (sec < 60) return `${sec}s ago`
  const min = Math.round(sec / 60)
  if (min < 60) return `${min}m ago`
  return `${Math.round(min / 60)}h ago`
}

function tierLabel(tier) {
  const value = String(tier || 'free').toLowerCase()
  if (
    value === 'plus' ||
    value === 'premium' ||
    value === 'max' ||
    value === 'enterprise'
  ) {
    return value
  }
  return 'free'
}

async function getAppOrigin() {
  const resp = await chrome.runtime.sendMessage({ type: 'RESOLVE_APP_ORIGIN' })
  return (resp?.appOrigin || 'http://localhost:5176').replace(/\/$/, '')
}

async function openAppPath(path) {
  const origin = (await getAppOrigin()).replace(/\/$/, '')
  const url = `${origin}${path.startsWith('/') ? path : `/${path}`}`
  chrome.tabs.create({ url })
}

function setAccountMenuOpen(open) {
  accountMenuOpen = open
  els.accountMenu?.classList.toggle('is-open', open)
  if (els.avatarBtn) {
    els.avatarBtn.setAttribute('aria-expanded', open ? 'true' : 'false')
  }
}

function closeAccountMenu() {
  setAccountMenuOpen(false)
}

function setActiveTab(tab) {
  activeTab = tab === 'saved' ? 'saved' : 'settings'
  const settingsOn = activeTab === 'settings'
  els.tabSettings?.classList.toggle('is-active', settingsOn)
  els.tabSaved?.classList.toggle('is-active', !settingsOn)
  els.tabSettings?.setAttribute('aria-selected', settingsOn ? 'true' : 'false')
  els.tabSaved?.setAttribute('aria-selected', settingsOn ? 'false' : 'true')
  if (els.panelSettings) els.panelSettings.hidden = !settingsOn
  if (els.panelSaved) els.panelSaved.hidden = settingsOn
  if (!settingsOn && !savedLoaded) void renderSavedDetails()
}

function setUsageRow(labelEl, barEl, quota) {
  if (!labelEl || !barEl) return
  if (!quota || !Number.isFinite(quota.used) || !Number.isFinite(quota.limit)) {
    labelEl.textContent = '—'
    barEl.style.width = '0%'
    return
  }
  labelEl.textContent = `${quota.used} / ${quota.limit}`
  const pct =
    quota.limit > 0 ? Math.min(100, Math.round((quota.used / quota.limit) * 100)) : 0
  barEl.style.width = `${pct}%`
}

async function renderUsage() {
  if (els.usageStatus) els.usageStatus.textContent = ''
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_AI_USAGE' })
    if (!resp?.ok) {
      setUsageRow(els.usageAutofillLabel, els.usageAutofillBar, null)
      setUsageRow(els.usageAgentLabel, els.usageAgentBar, null)
      if (els.usageStatus) {
        els.usageStatus.textContent = resp?.error || 'Usage unavailable'
      }
      return
    }
    setUsageRow(els.usageAutofillLabel, els.usageAutofillBar, resp.autofill)
    setUsageRow(els.usageAgentLabel, els.usageAgentBar, resp.agent)
  } catch {
    setUsageRow(els.usageAutofillLabel, els.usageAutofillBar, null)
    setUsageRow(els.usageAgentLabel, els.usageAgentBar, null)
    if (els.usageStatus) els.usageStatus.textContent = 'Usage unavailable'
  }
}

async function renderAuth() {
  const resp = await chrome.runtime.sendMessage({ type: 'GET_JOCUMENT_SESSION' })
  const signedIn = Boolean(resp?.signedIn)
  const email = resp?.email || ''
  const displayName =
    (typeof resp?.displayName === 'string' && resp.displayName.trim()) ||
    email.split('@')[0] ||
    'Padder user'
  currentAppOrigin = (resp?.appOrigin || (await getAppOrigin())).replace(/\/$/, '')

  const preferred = await chrome.storage.local.get('preferredAppOrigin')
  if (els.appOriginInput) {
    els.appOriginInput.value =
      preferred.preferredAppOrigin || currentAppOrigin || 'http://localhost:5176'
  }

  if (signedIn) {
    els.signedOutCard.hidden = true
    els.signedInBody.hidden = false
    els.avatarBtn.hidden = false
    els.avatarBtn.classList.remove('is-guest')
    els.avatarBtn.textContent = (displayName.charAt(0) || 'P').toUpperCase()
    els.avatarBtn.title = displayName
    els.avatarBtn.setAttribute('aria-label', `Account menu for ${displayName}`)
    els.menuName.textContent = displayName
    els.menuEmail.textContent = email

    const tier = tierLabel(resp?.subscriptionTier)
    els.planLabel.textContent = tier
    els.planLabel.classList.toggle('is-premium', tier !== 'free')

    void renderUsage()
  } else {
    els.signedOutCard.hidden = false
    els.signedInBody.hidden = true
    els.avatarBtn.hidden = true
    closeAccountMenu()
  }
}

async function activeTabMeta() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id || !tab.url?.startsWith('http')) {
    return { tab: null, hostname: '', enabled: true }
  }
  let hostname = ''
  try {
    hostname = new URL(tab.url).hostname
  } catch {
    hostname = ''
  }
  const resp = await chrome.runtime.sendMessage({
    type: 'GET_SITE_ENABLED',
    hostname,
  })
  return {
    tab,
    hostname,
    enabled: resp?.enabled !== false,
  }
}

async function renderSite() {
  const meta = await activeTabMeta()
  currentHostname = meta.hostname
  if (!meta.hostname) {
    els.siteHost.textContent = 'Not a web page'
    els.siteStatus.textContent = 'Unavailable'
    els.siteStatus.classList.add('is-off')
    els.siteEnabledToggle.checked = false
    els.siteEnabledToggle.disabled = true
    els.autofillBtn.disabled = true
    els.clearAutofillBtn.disabled = true
    if (els.saveDetailsBtn) els.saveDetailsBtn.disabled = true
    return
  }

  els.siteEnabledToggle.disabled = false
  els.siteHost.textContent = meta.hostname
  els.siteEnabledToggle.checked = meta.enabled
  els.siteStatus.textContent = meta.enabled
    ? 'Padder is on'
    : 'Padder is off for this site'
  els.siteStatus.classList.toggle('is-off', !meta.enabled)
  els.autofillBtn.disabled = !meta.enabled
  els.clearAutofillBtn.disabled = !meta.enabled
  if (els.saveDetailsBtn) els.saveDetailsBtn.disabled = !meta.enabled
}

async function renderCopilotStatus() {
  const data = await chrome.storage.local.get('lastFormCopilotPing')
  const ping = data.lastFormCopilotPing
  const meta = await activeTabMeta()
  if (!meta.tab?.id) {
    els.copilotStatusEl.textContent = 'Open a form tab to autofill.'
    return
  }
  if (!meta.enabled) {
    els.copilotStatusEl.textContent = 'Turn Padder on for this site to use autofill.'
    return
  }
  let live = null
  try {
    live = await chrome.tabs.sendMessage(meta.tab.id, { type: 'PING_FORM_COPILOT' })
  } catch {
    live = null
  }
  if (live?.ok) {
    els.copilotStatusEl.textContent = 'Active on this tab'
  } else if (ping?.href) {
    els.copilotStatusEl.textContent = `Last seen ${formatRelative(ping.at)} — refresh after reloading the extension`
  } else {
    els.copilotStatusEl.textContent =
      'Reload extension, then refresh this page to enable drafts'
  }
}

async function renderAiReportLink() {
  currentReportDocumentId = null
  if (els.aiReportBtn) els.aiReportBtn.disabled = true
  if (els.reportStatus) els.reportStatus.textContent = ''
  const meta = await activeTabMeta()
  if (!meta.hostname || !meta.tab?.url) {
    if (els.reportStatus) els.reportStatus.textContent = 'No form report for this tab.'
    return
  }
  let pagePath = '/'
  try {
    pagePath = new URL(meta.tab.url).pathname || '/'
  } catch {
    pagePath = '/'
  }
  try {
    const resp = await chrome.runtime.sendMessage({
      type: 'GET_TAB_FORM_REPORT',
      hostname: meta.hostname,
      pagePath,
    })
    if (resp?.documentId) {
      currentReportDocumentId = resp.documentId
      if (els.aiReportBtn) els.aiReportBtn.disabled = false
      if (els.reportStatus) els.reportStatus.textContent = ''
      return
    }
    if (els.reportStatus) {
      els.reportStatus.textContent = 'No Padder form doc for this tab yet.'
    }
  } catch {
    if (els.reportStatus) els.reportStatus.textContent = 'Could not resolve AI report.'
  }
}

function buildSavedItems(profile) {
  const items = []
  const slots = profile?.slots && typeof profile.slots === 'object' ? profile.slots : {}
  const answers = Array.isArray(profile?.answers) ? profile.answers : []

  for (const [key, row] of Object.entries(slots)) {
    if (!row || typeof row.value !== 'string' || !row.value.trim() || row.derived) {
      continue
    }
    items.push({
      key: `slot:${key}`,
      answerId: '',
      slotKey: key,
      label: row.label || key,
      value: row.value,
      source: row.source,
      updatedAt: Number(row.updatedAt) || 0,
    })
  }

  for (const row of answers) {
    const value = row?.value || row?.answer
    if (!row || !value) continue
    if (
      row.slot &&
      slots[row.slot] &&
      !slots[row.slot]?.derived &&
      slots[row.slot]?.value === value
    ) {
      continue
    }
    items.push({
      key: `answer:${row.id || `${row.label}-${value}`}`,
      answerId: row.id || '',
      slotKey: typeof row.slot === 'string' ? row.slot : '',
      label: row.question || row.label || 'Question',
      value: String(value),
      source: row.source,
      updatedAt: Number(row.updatedAt) || 0,
    })
  }

  items.sort((a, b) => b.updatedAt - a.updatedAt)
  return items
}

function filterSavedItems(items, query) {
  const q = String(query || '')
    .trim()
    .toLowerCase()
  if (!q) return items
  return items.filter((item) => {
    const hay = `${item.label || ''} ${item.value || ''} ${item.source || ''}`.toLowerCase()
    return hay.includes(q)
  })
}

function renderSavedList(items, trackingEnabled, query) {
  if (!els.savedList) return
  const scrollTop = els.savedList.scrollTop
  els.savedList.innerHTML = ''
  if (!trackingEnabled) {
    els.savedEmpty.hidden = false
    els.savedEmpty.textContent = 'Tracking is off.'
    els.clearAllSavedBtn.hidden = true
    return
  }
  const filtered = filterSavedItems(items, query)
  if (items.length === 0) {
    els.savedEmpty.hidden = false
    els.savedEmpty.textContent = 'Nothing saved yet.'
    els.clearAllSavedBtn.hidden = true
    return
  }
  if (filtered.length === 0) {
    els.savedEmpty.hidden = false
    els.savedEmpty.textContent = `No matches for “${String(query || '').trim()}”.`
    els.clearAllSavedBtn.hidden = false
    return
  }
  els.savedEmpty.hidden = true
  els.clearAllSavedBtn.hidden = false

  let currentDay = ''
  for (const item of filtered) {
    const day = historyDayLabel(item.updatedAt)
    if (day !== currentDay) {
      currentDay = day
      const bounds = historyDayBounds(item.updatedAt)
      const dayRow = document.createElement('div')
      dayRow.className = 'history-day'
      const label = document.createElement('span')
      label.textContent = day
      const clearDay = document.createElement('button')
      clearDay.type = 'button'
      clearDay.className = 'ghost'
      clearDay.textContent = 'Clear day'
      clearDay.addEventListener('click', async () => {
        if (els.savedStatus) els.savedStatus.textContent = 'Clearing…'
        try {
          const resp = await chrome.runtime.sendMessage({
            type: 'CLEAR_APPLICANT_HISTORY',
            from: bounds.from,
            to: bounds.to,
          })
          if (!resp?.ok) {
            if (els.savedStatus) {
              els.savedStatus.textContent = resp?.error || 'Could not clear day'
            }
            return
          }
          await renderSavedDetails()
          if (els.savedStatus) els.savedStatus.textContent = 'Day cleared.'
        } catch {
          if (els.savedStatus) els.savedStatus.textContent = 'Could not clear day'
        }
      })
      dayRow.append(label, clearDay)
      els.savedList.append(dayRow)
    }

    const row = document.createElement('div')
    row.className = 'saved-item'
    const body = document.createElement('div')
    body.className = 'saved-item__body'
    const meta = document.createElement('div')
    meta.className = 'saved-item__meta'
    meta.textContent = [historyTime(item.updatedAt), item.source].filter(Boolean).join(' · ')
    const q = document.createElement('div')
    q.className = 'saved-item__q'
    const qMark = document.createElement('span')
    qMark.textContent = 'Q'
    q.append(qMark, document.createTextNode(item.label))
    const a = document.createElement('div')
    a.className = 'saved-item__a'
    const aMark = document.createElement('span')
    aMark.textContent = 'A'
    a.append(aMark, document.createTextNode(item.value))
    body.append(meta, q, a)
    const clear = document.createElement('button')
    clear.type = 'button'
    clear.className = 'ghost'
    clear.textContent = 'Clear'
    clear.addEventListener('click', async () => {
      if (els.savedStatus) els.savedStatus.textContent = 'Clearing…'
      try {
        const resp = await chrome.runtime.sendMessage({
          type: 'FORGET_APPLICANT_HISTORY',
          answerId: item.answerId || '',
          slotKey: item.slotKey || '',
        })
        if (!resp?.ok) {
          if (els.savedStatus) {
            els.savedStatus.textContent = resp?.error || 'Could not clear'
          }
          return
        }
        await renderSavedDetails()
        if (els.savedStatus) els.savedStatus.textContent = 'Cleared.'
      } catch {
        if (els.savedStatus) els.savedStatus.textContent = 'Could not clear'
      }
    })
    row.append(body, clear)
    els.savedList.append(row)
  }
  els.savedList.scrollTop = scrollTop
}

async function renderSavedDetails() {
  if (els.savedStatus) els.savedStatus.textContent = ''
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_APPLICANT_PROFILE' })
    if (!resp?.ok) {
      savedLoaded = true
      cachedSavedItems = []
      els.savedEmpty.hidden = false
      els.savedEmpty.textContent = resp?.error || 'Could not load saved details'
      els.savedList.innerHTML = ''
      els.clearAllSavedBtn.hidden = true
      return
    }
    cachedTrackingEnabled = resp.trackingEnabled !== false
    if (els.trackingToggle) els.trackingToggle.checked = cachedTrackingEnabled
    cachedSavedItems = buildSavedItems(resp.profile)
    renderSavedList(
      cachedSavedItems,
      cachedTrackingEnabled,
      els.savedSearchInput?.value || '',
    )
    savedLoaded = true
  } catch {
    savedLoaded = true
    cachedSavedItems = []
    els.savedEmpty.hidden = false
    els.savedEmpty.textContent = 'Could not load saved details'
    els.savedList.innerHTML = ''
    els.clearAllSavedBtn.hidden = true
  }
}

els.avatarBtn?.addEventListener('click', (event) => {
  event.stopPropagation()
  setAccountMenuOpen(!accountMenuOpen)
})

document.addEventListener('mousedown', (event) => {
  const wrap = document.getElementById('accountWrap')
  if (!accountMenuOpen || !wrap) return
  if (!wrap.contains(event.target)) closeAccountMenu()
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeAccountMenu()
})

els.tabSettings?.addEventListener('click', () => setActiveTab('settings'))
els.tabSaved?.addEventListener('click', () => setActiveTab('saved'))

els.signInBtn.onclick = async () => {
  await openAppPath('/login')
}

els.menuSignOutBtn.onclick = async () => {
  closeAccountMenu()
  await chrome.runtime.sendMessage({ type: 'CLEAR_JOCUMENT_SESSION' })
  await renderAuth()
}

els.menuDashboardBtn.onclick = async () => {
  closeAccountMenu()
  await openAppPath('/dashboard')
}

els.menuSettingsBtn.onclick = async () => {
  closeAccountMenu()
  await openAppPath('/settings')
}

els.manageSubBtn.onclick = async () => {
  await openAppPath('/settings')
}

els.aiReportBtn?.addEventListener('click', async () => {
  if (!currentReportDocumentId) {
    if (els.reportStatus) {
      els.reportStatus.textContent = 'No Padder form doc for this tab yet.'
    }
    return
  }
  await openAppPath(`/document/${currentReportDocumentId}/report`)
})

els.siteEnabledToggle?.addEventListener('change', async (event) => {
  const enabled = Boolean(event.target?.checked)
  if (!currentHostname) {
    await renderSite()
    return
  }
  await chrome.runtime.sendMessage({
    type: 'SET_SITE_ENABLED',
    hostname: currentHostname,
    enabled,
  })
  await renderSite()
  await renderCopilotStatus()
})

els.saveOriginBtn?.addEventListener('click', async () => {
  const origin = els.appOriginInput.value.trim()
  const resp = await chrome.runtime.sendMessage({
    type: 'SET_PREFERRED_APP_ORIGIN',
    origin,
  })
  if (resp?.ok) {
    els.originMsg.textContent = `Saved: ${resp.appOrigin}`
  } else {
    els.originMsg.textContent = resp?.error || 'Could not save'
  }
})

els.autofillBtn?.addEventListener('click', async () => {
  const status = els.autofillStatus
  const meta = await activeTabMeta()
  if (!meta.tab?.id || !meta.tab.url?.startsWith('http')) {
    if (status) status.textContent = 'Open the form tab first.'
    return
  }
  if (!meta.enabled) {
    if (status) status.textContent = 'Turn Padder on for this site first.'
    return
  }
  try {
    const resp = await chrome.tabs.sendMessage(meta.tab.id, {
      type: 'AUTOFILL_WITH_PADDER',
    })
    if (status) {
      status.textContent =
        resp?.filled > 0
          ? `Filled ${resp.filled} on this form.`
          : 'Nothing saved matches the blank questions.'
    }
  } catch {
    if (status) status.textContent = 'Refresh the form tab, then try again.'
  }
})

els.clearAutofillBtn?.addEventListener('click', async () => {
  const status = els.autofillStatus
  const meta = await activeTabMeta()
  if (!meta.tab?.id || !meta.tab.url?.startsWith('http')) {
    if (status) status.textContent = 'Open the form tab first.'
    return
  }
  try {
    const resp = await chrome.tabs.sendMessage(meta.tab.id, {
      type: 'CLEAR_PADDER_AUTOFILL',
    })
    if (status) {
      status.textContent =
        resp?.cleared > 0
          ? `Cleared ${resp.cleared} text field${resp.cleared === 1 ? '' : 's'} Padder filled.`
          : 'No Padder text left to clear.'
    }
  } catch {
    if (status) status.textContent = 'Refresh the form tab, then try again.'
  }
})

els.saveDetailsBtn?.addEventListener('click', async () => {
  const status = els.saveDetailsStatus
  const meta = await activeTabMeta()
  if (!meta.tab?.id || !meta.tab.url?.startsWith('http')) {
    if (status) status.textContent = 'Open the form tab first.'
    return
  }
  if (!meta.enabled) {
    if (status) status.textContent = 'Turn Padder on for this site first.'
    return
  }
  if (els.saveDetailsBtn) els.saveDetailsBtn.disabled = true
  if (status) status.textContent = 'Saving…'
  try {
    const resp = await chrome.tabs.sendMessage(meta.tab.id, {
      type: 'SAVE_FORM_DETAILS',
    })
    if (resp?.disabled) {
      if (status) status.textContent = 'Turn Padder on for this site first.'
    } else if (!resp?.ok) {
      if (status) status.textContent = resp?.error || 'Could not save details.'
    } else if (resp.saved > 0) {
      if (status) {
        status.textContent = `Saved ${resp.saved} detail${resp.saved === 1 ? '' : 's'} from this tab.`
      }
      savedLoaded = false
      if (activeTab === 'saved') void renderSavedDetails()
    } else {
      if (status) {
        status.textContent =
          'No form answers found on this tab. Fill a field, then try again.'
      }
    }
  } catch {
    if (status) status.textContent = 'Refresh the form tab, then try again.'
  } finally {
    if (els.saveDetailsBtn) els.saveDetailsBtn.disabled = !meta.enabled
  }
})

els.trackingToggle?.addEventListener('change', async (event) => {
  const enabled = Boolean(event.target?.checked)
  const resp = await chrome.runtime.sendMessage({
    type: 'SET_ANSWER_TRACKING',
    enabled,
  })
  if (!resp?.ok) {
    if (els.savedStatus) els.savedStatus.textContent = resp?.error || 'Could not update tracking'
    els.trackingToggle.checked = !enabled
    return
  }
  await renderSavedDetails()
})

els.refreshSavedBtn?.addEventListener('click', () => {
  void renderSavedDetails()
})

els.savedSearchInput?.addEventListener('input', () => {
  renderSavedList(
    cachedSavedItems,
    cachedTrackingEnabled,
    els.savedSearchInput?.value || '',
  )
})

els.clearAllSavedBtn?.addEventListener('click', async () => {
  if (els.savedStatus) els.savedStatus.textContent = 'Clearing…'
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'CLEAR_APPLICANT_PROFILE' })
    if (!resp?.ok) {
      if (els.savedStatus) {
        els.savedStatus.textContent = resp?.error || 'Could not clear saved details'
      }
      return
    }
    cachedSavedItems = []
    renderSavedList([], cachedTrackingEnabled, els.savedSearchInput?.value || '')
    await renderSavedDetails()
    if (els.savedStatus) els.savedStatus.textContent = 'All saved details cleared.'
  } catch {
    if (els.savedStatus) els.savedStatus.textContent = 'Could not clear saved details'
  }
})

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  void renderAuth()
  void renderSite()
  void renderCopilotStatus()
  void renderAiReportLink()
  if (activeTab === 'saved') void renderSavedDetails()
})

void renderAuth()
void renderSite()
void renderCopilotStatus()
void renderAiReportLink()
