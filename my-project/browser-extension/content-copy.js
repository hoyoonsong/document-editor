/** One listener set per frame. Manifest + dynamic injection used to stack two. */
;(() => {
if (globalThis.__jocumentCopyListener) return
globalThis.__jocumentCopyListener = true

/** Skip copies inside the doc editor so we keep the external site as source. */
function isDocumentEditorPage() {
  return /\/document\/[0-9a-f-]{8,}/i.test(location.pathname)
}

const MAIN_WORLD_EVENT = 'doc-editor-ps-record'

let lastRecorded = { url: '', at: 0 }

function pageUrlForRecord() {
  try {
    if (window.top !== window) {
      const topHref = window.top.location.href
      if (topHref.startsWith('http://') || topHref.startsWith('https://')) {
        return topHref
      }
    }
  } catch {
    /* cross-origin frame — background will use sender.tab.url */
  }
  return location.href
}

function pageTitleForRecord() {
  try {
    if (window.top !== window) return window.top.document.title || document.title
  } catch {
    /* ignore */
  }
  return document.title
}

function recordCopy(trigger) {
  if (isDocumentEditorPage()) return

  const url = pageUrlForRecord()
  const now = Date.now()
  // Copy, cut, and the Cmd/Ctrl+C keyup fallback all fire for one shortcut.
  // Keep a single record; a later copy on the same page still counts.
  if (url.startsWith('http') && url === lastRecorded.url && now - lastRecorded.at < 1500) {
    return
  }
  if (url.startsWith('http')) lastRecorded = { url, at: now }

  let hostname = ''
  try {
    hostname = new URL(url).hostname
  } catch {
    hostname = location.hostname
  }

  const payload = {
    type: 'RECORD_COPY',
    url: url.startsWith('http') ? url : undefined,
    title: pageTitleForRecord(),
    hostname,
    copiedAt: now,
    trigger: trigger || 'copy',
  }

  const finish = (res, err) => {
    void chrome.storage.local.set({
      lastCopyDebug: {
        ok: !err && res?.ok !== false,
        url: url.startsWith('http') ? url : '(tab)',
        hostname,
        at: now,
        trigger: trigger || 'copy',
        error: err ?? null,
        entryCount: res?.entryCount ?? null,
        frame: window.top === window ? 'top' : 'sub',
      },
    })
  }

  const send = (attempt) => {
    chrome.runtime.sendMessage(payload, (res) => {
      const err = chrome.runtime.lastError?.message
      if (!err) {
        finish(res, null)
        return
      }
      if (attempt === 0) {
        chrome.runtime.sendMessage({ type: 'ENSURE_COPY_SCRIPTS' }, () => {
          setTimeout(() => send(1), 80)
        })
        return
      }
      setTimeout(() => {
        chrome.runtime.sendMessage(payload, (res2) => {
          finish(res2, chrome.runtime.lastError?.message ?? err)
        })
      }, 120)
    })
  }
  send(0)
}

function onCopyKey(ev) {
  if (ev.key !== 'c' && ev.key !== 'C') return
  if (!(ev.metaKey || ev.ctrlKey)) return
  if (ev.altKey) return
  setTimeout(() => recordCopy('keyup'), 80)
}

document.addEventListener('copy', () => recordCopy('copy'), true)
document.addEventListener('cut', () => recordCopy('cut'), true)
document.addEventListener('keyup', onCopyKey, true)
window.addEventListener('copy', () => recordCopy('copy-window'), true)
window.addEventListener('keyup', onCopyKey, true)

document.addEventListener(MAIN_WORLD_EVENT, (ev) => {
  const trigger =
    ev instanceof CustomEvent && ev.detail && typeof ev.detail.trigger === 'string'
      ? ev.detail.trigger
      : 'main-world'
  recordCopy(trigger)
})

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'RECORD_THIS_TAB') {
    lastRecorded = { url: '', at: 0 }
    recordCopy('manual')
    sendResponse({ ok: true })
    return
  }
  if (msg?.type === 'PING_COPY_SCRIPT') {
    sendResponse({
      ok: true,
      hostname: location.hostname,
      href: location.href,
      isTop: window.top === window,
    })
  }
})

if (!isDocumentEditorPage()) {
  void chrome.storage.local.set({
    lastCopyScriptPing: {
      hostname: location.hostname,
      href: location.href,
      at: Date.now(),
      frame: window.top === window ? 'top' : 'sub',
    },
  })
  void chrome.runtime.sendMessage({ type: 'ENSURE_COPY_SCRIPTS' })
}
})()
