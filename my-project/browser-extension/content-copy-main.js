/**
 * Runs in the page's JS world (not isolated). Sees copy/key events that never
 * reach extension content scripts (shadow DOM, some React apps, etc.).
 * Signals the isolated script via a DOM CustomEvent.
 */
;(function () {
  if (window.__jocumentCopyMainListener) return
  window.__jocumentCopyMainListener = true
  if (/\/document\/[0-9a-f-]{8,}/i.test(location.pathname)) return

  const EVENT = 'doc-editor-ps-record'

  function signal(trigger) {
    try {
      document.dispatchEvent(
        new CustomEvent(EVENT, {
          detail: { trigger, href: location.href, at: Date.now() },
          bubbles: true,
          composed: true,
        }),
      )
    } catch {
      /* ignore */
    }
  }

  function onCopyKey(ev) {
    if (ev.key !== 'c' && ev.key !== 'C') return
    if (!(ev.metaKey || ev.ctrlKey)) return
    if (ev.altKey) return
    setTimeout(() => signal('keyup-main'), 80)
  }

  window.addEventListener('copy', () => signal('copy-main'), true)
  window.addEventListener('cut', () => signal('cut-main'), true)
  window.addEventListener('keyup', onCopyKey, true)
  document.addEventListener('copy', () => signal('copy-main-doc'), true)
  document.addEventListener('keyup', onCopyKey, true)
})()
