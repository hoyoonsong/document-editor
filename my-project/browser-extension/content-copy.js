/** One listener set per frame. Manifest + dynamic injection used to stack two. */
;(() => {
if (globalThis.__jocumentCopyListener) return
globalThis.__jocumentCopyListener = true

/** Skip copies inside the doc editor so we keep the external site as source. */
function isDocumentEditorPage() {
  return /\/document\/[0-9a-f-]{8,}/i.test(location.pathname)
}

const MAIN_WORLD_EVENT = 'doc-editor-ps-record'

let lastRecorded = { url: '', at: 0, hadText: false }
/** Docs/canvas apps often clear selection before the copy event; keep a short cache. */
let selectionCache = { text: '', at: 0 }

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

function normalizeCopyText(raw) {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4000)
}

function selectedCopyText() {
  try {
    return normalizeCopyText(document.getSelection?.()?.toString?.() || '')
  } catch {
    return ''
  }
}

function activeElementText() {
  try {
    const el = document.activeElement
    if (!el) return ''
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      const start = el.selectionStart
      const end = el.selectionEnd
      if (typeof start === 'number' && typeof end === 'number' && end > start) {
        return normalizeCopyText(el.value.slice(start, end))
      }
      return ''
    }
    if (el.isContentEditable) {
      return normalizeCopyText(document.getSelection?.()?.toString?.() || '')
    }
  } catch {
    /* ignore */
  }
  return ''
}

function refreshSelectionCache() {
  const text = selectedCopyText() || activeElementText()
  if (text) selectionCache = { text, at: Date.now() }
}

function cachedSelectionText() {
  if (!selectionCache.text) return ''
  if (Date.now() - selectionCache.at > 8000) return ''
  return selectionCache.text
}

function resolveCopyText(extraText) {
  const fromExtra =
    typeof extraText === 'string' ? normalizeCopyText(extraText) : ''
  if (fromExtra) return fromExtra
  return selectedCopyText() || activeElementText() || cachedSelectionText()
}

function recordCopy(trigger, extra = {}) {
  if (isDocumentEditorPage()) return

  const url = pageUrlForRecord()
  const now = Date.now()
  const text = resolveCopyText(extra.text)

  // Soft local dedupe: skip empty duplicates, but always forward when we have
  // text the earlier burst may have missed (common on Google Docs).
  if (url.startsWith('http') && url === lastRecorded.url && now - lastRecorded.at < 1500) {
    if (!text || lastRecorded.hadText) return
  } else if (url.startsWith('http')) {
    lastRecorded = { url, at: now, hadText: Boolean(text) }
  }
  if (url.startsWith('http') && text) lastRecorded.hadText = true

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
    text: text || undefined,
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
        textLen: text ? text.length : 0,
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

function textFromClipboardEvent(ev) {
  try {
    return normalizeCopyText(ev?.clipboardData?.getData?.('text/plain') || '')
  } catch {
    return ''
  }
}

function onCopyEvent(ev, trigger) {
  recordCopy(trigger, { text: textFromClipboardEvent(ev) })
}

function onCopyKey(ev, trigger) {
  if (ev.key !== 'c' && ev.key !== 'C') return
  if (!(ev.metaKey || ev.ctrlKey)) return
  if (ev.altKey) return
  refreshSelectionCache()
  // keydown catches Docs before it swallows the gesture; keyup is a backup.
  const delay = trigger === 'keydown' ? 0 : 80
  setTimeout(() => recordCopy(trigger), delay)
}

document.addEventListener('selectionchange', refreshSelectionCache, true)
document.addEventListener('mouseup', refreshSelectionCache, true)
document.addEventListener('keyup', refreshSelectionCache, true)

// Capture runs early (URL logged even if the page blocks bubble).
// Bubble runs after Google Docs / similar apps write clipboardData.
document.addEventListener('copy', (ev) => onCopyEvent(ev, 'copy'), true)
document.addEventListener('copy', (ev) => onCopyEvent(ev, 'copy-bubble'), false)
document.addEventListener('cut', (ev) => onCopyEvent(ev, 'cut'), true)
document.addEventListener('cut', (ev) => onCopyEvent(ev, 'cut-bubble'), false)
document.addEventListener('keydown', (ev) => onCopyKey(ev, 'keydown'), true)
document.addEventListener('keyup', (ev) => onCopyKey(ev, 'keyup'), true)
window.addEventListener('copy', (ev) => onCopyEvent(ev, 'copy-window'), true)
window.addEventListener('copy', (ev) => onCopyEvent(ev, 'copy-window-bubble'), false)
window.addEventListener('keydown', (ev) => onCopyKey(ev, 'keydown-window'), true)
window.addEventListener('keyup', (ev) => onCopyKey(ev, 'keyup-window'), true)

document.addEventListener(MAIN_WORLD_EVENT, (ev) => {
  const detail =
    ev instanceof CustomEvent && ev.detail && typeof ev.detail === 'object'
      ? ev.detail
      : null
  const trigger =
    detail && typeof detail.trigger === 'string' ? detail.trigger : 'main-world'
  const text = detail && typeof detail.text === 'string' ? detail.text : ''
  if (text) selectionCache = { text: normalizeCopyText(text), at: Date.now() }
  recordCopy(trigger, { text })
})

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'RECORD_THIS_TAB') {
    lastRecorded = { url: '', at: 0, hadText: false }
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
