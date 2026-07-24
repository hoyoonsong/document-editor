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
    authStatusEl.innerHTML = `<span class="ok">Signed in</span> as ${email || 'Jocument user'}`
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
      'Not signed in — open Jocument, sign in, then come back here.'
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

recordBtn.addEventListener('click', () => {
  void recordActiveTab()
})

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  void render()
  void renderAuth()
  void renderCopilotStatus()
})

void render()
void renderAuth()
void renderCopilotStatus()
const refreshTimer = setInterval(() => {
  void render()
}, 800)
window.addEventListener('unload', () => clearInterval(refreshTimer))
