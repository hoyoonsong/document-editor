const listEl = document.getElementById('list')
const warnEl = document.getElementById('warn')
const statusEl = document.getElementById('status')
const recordBtn = document.getElementById('recordBtn')

function formatWhen(ts) {
  const sec = Math.round((Date.now() - ts) / 1000)
  if (sec < 60) return `${sec}s ago`
  const min = Math.round(sec / 60)
  if (min < 60) return `${min}m ago`
  return `${Math.round(min / 60)}h ago`
}

async function recordActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id) {
    statusEl.textContent = 'No active tab.'
    return
  }

  if (tab.url && /\/document\/[0-9a-f-]{8,}/i.test(new URL(tab.url).pathname)) {
    statusEl.textContent =
      'Open the site you copied FROM (e.g. Stanford), not the editor, then click Record.'
    return
  }

  let recorded = false

  // Prefer content script (same as Cmd+C path).
  try {
    const ping = await chrome.tabs.sendMessage(tab.id, { type: 'RECORD_THIS_TAB' })
    if (ping?.ok) recorded = true
  } catch {
    /* content script missing on this tab — fall back below */
  }

  // Fallback: record from tab URL (works even if content script never loaded).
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

  if (recorded) {
    statusEl.textContent = `Recorded: ${tab.url ?? 'tab'}`
  } else {
    statusEl.textContent = 'Could not record (refresh this tab and try again).'
  }

  await render()
}

async function render() {
  const data = await chrome.storage.local.get([
    'pasteSourceCopies',
    'lastCopyDebug',
    'lastCopyScriptPing',
    'lastRecordOk',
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
    warnEl.textContent =
      'No copies yet. On the source site press Cmd+C. After updating the extension, click Reload on chrome://extensions.'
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

  const recordErr = data.lastRecordError
  if (recordErr?.message) {
    warnEl.hidden = false
    warnEl.textContent = `Background error: ${recordErr.message}`
  } else if (debug?.error) {
    warnEl.hidden = false
    warnEl.textContent = `Page error: ${debug.error}`
  } else if (debug?.ok && debug.url) {
    const t = debug.trigger ? ` (${debug.trigger})` : ''
    const n =
      debug.entryCount != null ? ` · ${debug.entryCount} in buffer` : ''
    statusEl.textContent = `Last copy${t}: ${debug.hostname}${n}`
  } else if (!ping?.hostname) {
    statusEl.textContent =
      'Copy script not on this tab — switch to the tab once or refresh, then Cmd+C.'
  }
}

recordBtn.addEventListener('click', () => {
  void recordActiveTab()
})

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  if (changes.pasteSourceCopies || changes.lastCopyDebug) {
    void render()
  }
})

void render()
// Refresh while popup is open so Cmd+C shows up without reopening.
const refreshTimer = setInterval(() => {
  void render()
}, 800)
window.addEventListener('unload', () => clearInterval(refreshTimer))
