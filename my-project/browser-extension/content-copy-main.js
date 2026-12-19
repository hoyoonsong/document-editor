/**
 * Runs in the page's JS world (not isolated). Sees copy/key events that never
 * reach extension content scripts (shadow DOM, some React apps, Google Docs).
 * Signals the isolated script via a DOM CustomEvent.
 */
;(function () {
  if (window.__jocumentCopyMainListener) return
  window.__jocumentCopyMainListener = true
  if (/\/document\/[0-9a-f-]{8,}/i.test(location.pathname)) return

  const EVENT = 'doc-editor-ps-record'
  let selectionCache = { text: '', at: 0 }
  let lastSignalAt = 0

  function normalize(raw) {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4000)
  }

  function selectedText() {
    try {
      return normalize(document.getSelection?.()?.toString?.() || '')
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
          return normalize(el.value.slice(start, end))
        }
      }
    } catch {
      /* ignore */
    }
    return ''
  }

  function refreshSelectionCache() {
    const text = selectedText() || activeElementText()
    if (text) selectionCache = { text, at: Date.now() }
  }

  function cachedText() {
    if (!selectionCache.text) return ''
    if (Date.now() - selectionCache.at > 8000) return ''
    return selectionCache.text
  }

  function bestText(preferred) {
    const fromEvent = normalize(preferred)
    if (fromEvent) return fromEvent
    return selectedText() || activeElementText() || cachedText()
  }

  function signal(trigger, text) {
    const payload = bestText(text)
    const now = Date.now()
    // Avoid spamming identical empty signals from capture+bubble in the same tick.
    if (!payload && now - lastSignalAt < 40) return
    lastSignalAt = now
    if (payload) selectionCache = { text: payload, at: now }
    try {
      document.dispatchEvent(
        new CustomEvent(EVENT, {
          detail: {
            trigger,
            href: location.href,
            at: now,
            text: payload,
          },
          bubbles: true,
          composed: true,
        }),
      )
    } catch {
      /* ignore */
    }
  }

  function textFromEvent(ev) {
    try {
      return normalize(ev?.clipboardData?.getData?.('text/plain') || '')
    } catch {
      return ''
    }
  }

  function onCopyLike(ev, trigger) {
    const immediate = textFromEvent(ev)
    signal(trigger, immediate)
    // Google Docs often fills clipboardData after capture; bubble/microtask catches it.
    if (!immediate) {
      queueMicrotask(() => {
        const later = textFromEvent(ev) || bestText('')
        if (later) signal(trigger + '-late', later)
      })
      setTimeout(() => {
        try {
          if (!navigator.clipboard?.readText) return
          void navigator.clipboard.readText().then((t) => {
            const text = normalize(t)
            if (text) signal(trigger + '-clipboard', text)
          })
        } catch {
          /* permission / unavailable */
        }
      }, 60)
    }
  }

  function onCopyKey(ev, trigger) {
    if (ev.key !== 'c' && ev.key !== 'C') return
    if (!(ev.metaKey || ev.ctrlKey)) return
    if (ev.altKey) return
    refreshSelectionCache()
    const delay = trigger.indexOf('keydown') >= 0 ? 0 : 80
    setTimeout(() => signal(trigger, bestText('')), delay)
  }

  document.addEventListener('selectionchange', refreshSelectionCache, true)
  document.addEventListener('mouseup', refreshSelectionCache, true)
  document.addEventListener('keyup', refreshSelectionCache, true)

  window.addEventListener('copy', (ev) => onCopyLike(ev, 'copy-main'), true)
  window.addEventListener('copy', (ev) => onCopyLike(ev, 'copy-main-bubble'), false)
  window.addEventListener('cut', (ev) => onCopyLike(ev, 'cut-main'), true)
  window.addEventListener('cut', (ev) => onCopyLike(ev, 'cut-main-bubble'), false)
  window.addEventListener('keydown', (ev) => onCopyKey(ev, 'keydown-main'), true)
  window.addEventListener('keyup', (ev) => onCopyKey(ev, 'keyup-main'), true)
  document.addEventListener('copy', (ev) => onCopyLike(ev, 'copy-main-doc'), true)
  document.addEventListener('copy', (ev) => onCopyLike(ev, 'copy-main-doc-bubble'), false)
  document.addEventListener('keydown', (ev) => onCopyKey(ev, 'keydown-main-doc'), true)
  document.addEventListener('keyup', (ev) => onCopyKey(ev, 'keyup-main-doc'), true)
})()
