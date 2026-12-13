const listEl = document.getElementById('list')
const warnEl = document.getElementById('warn')
const statusEl = document.getElementById('status')
const recordBtn = document.getElementById('recordBtn')
const authStatusEl = document.getElementById('authStatus')
const signInBtn = document.getElementById('signInBtn')
const signOutBtn = document.getElementById('signOutBtn')
const permsBox = document.getElementById('permsBox')
const permsList = document.getElementById('permsList')
const appOriginInput = document.getElementById('appOriginInput')
const saveOriginBtn = document.getElementById('saveOriginBtn')
const originMsg = document.getElementById('originMsg')
const copilotStatusEl = document.getElementById('copilotStatus')

function permRow(label, on) {
  const cls = on ? 'ok' : 'off'
  const state = on ? 'On' : 'Off'
  return `<li><span class="${cls}">${state}</span> · ${label}</li>`
}

function formatWhen(ts) {
  const sec = Math.round((Date.now() - ts) / 1000)
  if (sec < 60) return `${sec}s ago`
  const min = Math.round(sec / 60)
  if (min < 60) return `${min}m ago`
  return `${Math.round(min / 60)}h ago`
}

async function getAppOrigin() {
  const resp = await chrome.runtime.sendMessage({ type: 'RESOLVE_APP_ORIGIN' })
  return (resp?.appOrigin || 'http://localhost:5176').replace(/\/$/, '')
}

async function renderAuth() {
  const resp = await chrome.runtime.sendMessage({ type: 'GET_JOCUMENT_SESSION' })
  const signedIn = Boolean(resp?.signedIn)
  const email = resp?.email
  const appOrigin = (resp?.appOrigin || (await getAppOrigin())).replace(/\/$/, '')

  const preferred = await chrome.storage.local.get('preferredAppOrigin')
  appOriginInput.value =
    preferred.preferredAppOrigin || appOrigin || 'http://localhost:5176'

  if (signedIn) {
    authStatusEl.innerHTML = `<span class="ok">Signed in</span> as ${email || 'Padder user'}`
    signInBtn.hidden = true
    signOutBtn.hidden = false
    const autofill =
      typeof resp?.canUseAiAutofill === 'boolean' ? resp.canUseAiAutofill : true
    const agent =
      typeof resp?.canUseAiAgent === 'boolean' ? resp.canUseAiAgent : true
    const report =
      typeof resp?.canViewAiReport === 'boolean' ? resp.canViewAiReport : true
    permsList.innerHTML = [
      permRow('AI autofill', autofill),
      permRow('AI agent', agent),
      permRow('AI report', report),
    ].join('')
    permsBox.hidden = false
  } else {
    authStatusEl.textContent =
      'Not signed in — open Padder, sign in, then come back here.'
    signInBtn.hidden = false
    signOutBtn.hidden = true
    permsBox.hidden = true
    permsList.innerHTML = ''
  }

  signInBtn.onclick = async () => {
    const origin = (await getAppOrigin()).replace(/\/$/, '')
    chrome.tabs.create({ url: `${origin}/login` })
  }
  signOutBtn.onclick = async () => {
    await chrome.runtime.sendMessage({ type: 'CLEAR_JOCUMENT_SESSION' })
    await renderAuth()
  }
}

saveOriginBtn.addEventListener('click', async () => {
  const origin = appOriginInput.value.trim()
  const resp = await chrome.runtime.sendMessage({
    type: 'SET_PREFERRED_APP_ORIGIN',
    origin,
  })
  if (resp?.ok) {
    originMsg.textContent = `Saved: ${resp.appOrigin}`
  } else {
    originMsg.textContent = resp?.error || 'Could not save'
  }
})

async function renderCopilotStatus() {
  const data = await chrome.storage.local.get('lastFormCopilotPing')
  const ping = data.lastFormCopilotPing
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  let live = null
  if (tab?.id && tab.url?.startsWith('http')) {
    try {
      live = await chrome.tabs.sendMessage(tab.id, { type: 'PING_FORM_COPILOT' })
    } catch {
      live = null
    }
  }
  if (live?.ok) {
    copilotStatusEl.textContent = `Active on this tab`
  } else if (ping?.href) {
    copilotStatusEl.textContent = `Last seen ${formatWhen(ping.at)} — refresh the page after reloading the extension`
  } else {
    copilotStatusEl.textContent =
      'Reload extension, then refresh this page to enable drafts'
  }
}

async function recordActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id) {
    statusEl.textContent = 'No active tab.'
    return
  }

  if (tab.url && /\/document\/[0-9a-f-]{8,}/i.test(new URL(tab.url).pathname)) {
    statusEl.textContent =
      'Open the site you copied FROM, not the editor, then click Record.'
    return
  }

  let recorded = false
  try {
    const ping = await chrome.tabs.sendMessage(tab.id, { type: 'RECORD_THIS_TAB' })
    if (ping?.ok) recorded = true
  } catch {
    /* fall through */
  }

  if (!recorded && tab.url?.startsWith('http')) {
    let hostname = ''
    try {
      hostname = new URL(tab.url).hostname
    } catch {
      /* ignore */
    }
    await chrome.runtime.sendMessage({
      type: 'RECORD_COPY',
      url: tab.url,
      title: tab.title || '',
      hostname,
      copiedAt: Date.now(),
      trigger: 'popup-fallback',
    })
    recorded = true
  }

  statusEl.textContent = recorded
    ? `Recorded: ${tab.url ?? 'tab'}`
    : 'Could not record — refresh the tab and try again.'
  await render()
}

async function render() {
  const data = await chrome.storage.local.get([
    'pasteSourceCopies',
    'lastCopyDebug',
    'lastCopyScriptPing',
    'lastRecordError',
  ])
  const copies = Array.isArray(data.pasteSourceCopies) ? data.pasteSourceCopies : []
  const debug = data.lastCopyDebug
  const ping = data.lastCopyScriptPing

  if (ping?.hostname) {
    statusEl.textContent = `Script on ${ping.hostname} (${formatWhen(ping.at)})`
  }

  if (copies.length === 0) {
    warnEl.hidden = false
    warnEl.textContent = 'No copies yet. Press Cmd+C on a source site.'
    listEl.innerHTML = '<li class="empty">No copies in buffer</li>'
  } else {
    warnEl.hidden = true
    listEl.innerHTML = copies
      .slice(0, 8)
      .map(
        (c) => `
      <li>
        <div class="host">${c.hostname || 'site'} · ${formatWhen(c.copiedAt)}</div>
        <div class="url">${c.url}</div>
      </li>`,
      )
      .join('')
  }

  if (data.lastRecordError?.message) {
    warnEl.hidden = false
    warnEl.textContent = `Background error: ${data.lastRecordError.message}`
  } else if (debug?.error) {
    warnEl.hidden = false
    warnEl.textContent = `Page error: ${debug.error}`
  }
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function historyTime(ts) {
  const date = new Date(Number(ts) || 0)
  if (!Number(ts)) return '—'
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function historyDayLabel(ts) {
  if (!Number(ts)) return 'Earlier'
  const date = new Date(Number(ts))
  const today = new Date()
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  if (dayStart === start) return 'Today'
  if (dayStart === start - 86400000) return 'Yesterday'
  return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}

function historyDayBounds(ts) {
  if (!Number(ts)) return { from: 0, to: 1 }
  const date = new Date(Number(ts))
  const from = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const to = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
  return { from, to }
}

function historyItems(profile) {
  const slots = profile?.slots && typeof profile.slots === 'object' ? profile.slots : {}
  const answers = Array.isArray(profile?.answers) ? profile.answers : []
  const items = []
  for (const [key, row] of Object.entries(slots)) {
    if (!row || typeof row.value !== 'string' || !row.value.trim() || row.derived) continue
    items.push({
      slotKey: key,
      answerId: '',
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
      !slots[row.slot].derived &&
      slots[row.slot].value === value
    ) {
      continue
    }
    items.push({
      slotKey: '',
      answerId: row.id || '',
      label: row.question || row.label || 'Question',
      value,
      source: row.source,
      updatedAt: Number(row.updatedAt) || 0,
    })
  }
  items.sort((a, b) => b.updatedAt - a.updatedAt)
  return items
}

async function renderProfile() {
  const list = document.getElementById('profileList')
  const toggle = document.getElementById('trackAnswersToggle')
  const syncStatus = document.getElementById('neopplySyncStatus')
  if (!list) return
  const scrollTop = list.scrollTop
  const resp = await chrome.runtime.sendMessage({ type: 'GET_APPLICANT_PROFILE' })
  const trackingOn = resp?.trackingEnabled !== false
  if (toggle) toggle.checked = trackingOn
  const sync = resp?.neopplySync
  if (syncStatus) {
    if (sync?.ok && sync.imported > 0) {
      syncStatus.textContent = 'Neopply profile and past answers are included.'
    } else if (sync?.missing) {
      syncStatus.textContent = 'Open Neopply in a tab while signed in to import past answers.'
    } else {
      syncStatus.textContent = ''
    }
  }
  if (!trackingOn) {
    list.innerHTML = '<div class="empty">Tracking is off. Turn it on to log answers for later.</div>'
    return
  }
  const items = historyItems(resp?.profile)
  if (items.length === 0) {
    list.innerHTML = '<div class="empty">Nothing saved yet.</div>'
    return
  }
  const parts = []
  let currentDay = ''
  for (const item of items) {
    const day = historyDayLabel(item.updatedAt)
    if (day !== currentDay) {
      currentDay = day
      const bounds = historyDayBounds(item.updatedAt)
      parts.push(
        `<div class="history-day"><span>${escapeHtml(day)}</span><button type="button" data-clear-from="${bounds.from}" data-clear-to="${bounds.to}">Clear day</button></div>`,
      )
    }
    const short = String(item.value || '').replace(/\s+/g, ' ').trim()
    const shown = short.length > 72 ? `${short.slice(0, 72)}…` : short
    const from =
      item.source === 'neopply'
        ? ' <span class="from-neopply">Neopply</span>'
        : item.source === 'doc'
          ? ' · Saved doc'
          : ''
    parts.push(
      `<div class="history-item"><div class="history-time">${escapeHtml(historyTime(item.updatedAt))}</div><div><div class="host">${escapeHtml(item.label)}${from}</div><div class="url">${escapeHtml(shown)}</div></div><button type="button" data-forget-answer="${escapeHtml(item.answerId)}" data-forget-slot="${escapeHtml(item.slotKey)}">Clear</button></div>`,
    )
  }
  list.innerHTML = parts.join('')
  list.scrollTop = scrollTop
}

document.getElementById('trackAnswersToggle')?.addEventListener('change', async (event) => {
  const enabled = Boolean(event.target?.checked)
  await chrome.runtime.sendMessage({ type: 'SET_ANSWER_TRACKING', enabled })
  await renderProfile()
})

document.getElementById('autofillBtn')?.addEventListener('click', async () => {
  const status = document.getElementById('autofillStatus')
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id || !tab.url?.startsWith('http')) {
    if (status) status.textContent = 'Open the form tab first.'
    return
  }
  try {
    const resp = await chrome.tabs.sendMessage(tab.id, { type: 'AUTOFILL_WITH_PADDER' })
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

document.getElementById('clearAutofillBtn')?.addEventListener('click', async () => {
  const status = document.getElementById('autofillStatus')
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id || !tab.url?.startsWith('http')) {
    if (status) status.textContent = 'Open the form tab first.'
    return
  }
  try {
    const resp = await chrome.tabs.sendMessage(tab.id, { type: 'CLEAR_PADDER_AUTOFILL' })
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

document.getElementById('clearProfileBtn')?.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'CLEAR_APPLICANT_PROFILE' })
  await renderProfile()
})

document.getElementById('profileList')?.addEventListener('click', async (event) => {
  const target = event.target
  if (!(target instanceof Element)) return
  const dayBtn = target.closest('[data-clear-from]')
  if (dayBtn) {
    await chrome.runtime.sendMessage({
      type: 'CLEAR_APPLICANT_HISTORY',
      from: Number(dayBtn.getAttribute('data-clear-from')),
      to: Number(dayBtn.getAttribute('data-clear-to')),
    })
    await renderProfile()
    return
  }
  const itemBtn = target.closest('[data-forget-answer], [data-forget-slot]')
  if (!itemBtn) return
  await chrome.runtime.sendMessage({
    type: 'FORGET_APPLICANT_HISTORY',
    answerId: itemBtn.getAttribute('data-forget-answer') || '',
    slotKey: itemBtn.getAttribute('data-forget-slot') || '',
  })
  await renderProfile()
})

recordBtn.addEventListener('click', () => {
  void recordActiveTab()
})

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  void render()
  void renderAuth()
  void renderCopilotStatus()
  void renderProfile()
})

void render()
void renderAuth()
void renderCopilotStatus()
void renderProfile()
const refreshTimer = setInterval(() => {
  void render()
}, 800)
window.addEventListener('unload', () => clearInterval(refreshTimer))
