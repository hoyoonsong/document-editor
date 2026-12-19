/**
 * Page world (not the extension's isolated world). CKEditor 5 keeps the answer
 * in its model — isolated-world DOM writes never update Common App.
 *
 * Primary writes now go through chrome.scripting (MAIN) from the background.
 * This file remains as a fast path via DOM event / postMessage.
 */
;(() => {
  const VERSION = 5
  if (window.__padderFormMainVersion === VERSION) return
  if (typeof window.__padderFormMainHandler === 'function') {
    document.removeEventListener('padder-write-host-field', window.__padderFormMainHandler, true)
  }
  if (typeof window.__padderFormMainMsg === 'function') {
    window.removeEventListener('message', window.__padderFormMainMsg, true)
  }
  window.__padderFormMainVersion = VERSION

  function add(nodes, el) {
    if (el && el.nodeType === 1 && !nodes.includes(el)) nodes.push(el)
  }

  function findCkeditor(el) {
    if (!el || el.nodeType !== 1) return null
    const nodes = []
    add(nodes, el)
    if (el.closest) {
      add(nodes, el.closest('.ck-editor__editable'))
      add(nodes, el.closest('ca-ckeditor'))
      add(nodes, el.closest('.ck-editor'))
    }
    const scope =
      (el.closest && el.closest('ca-ckeditor, .ck-editor, .ck-body-wrapper')) ||
      el.parentElement ||
      el
    add(nodes, scope)
    if (scope && scope.querySelectorAll) {
      scope
        .querySelectorAll('.ck-editor__editable, [contenteditable="true"]')
        .forEach((node) => add(nodes, node))
    }
    for (const node of nodes) {
      const editor = node.ckeditorInstance
      if (editor && typeof editor.setData === 'function') return editor
    }
    // Closest editable on the page that actually has an instance.
    let best = null
    let bestDist = Infinity
    const all = document.querySelectorAll('.ck-editor__editable')
    for (const node of all) {
      const editor = node.ckeditorInstance
      if (!editor || typeof editor.setData !== 'function') continue
      if (el === node || el.contains?.(node) || node.contains?.(el)) return editor
      try {
        const a = el.getBoundingClientRect?.()
        const b = node.getBoundingClientRect?.()
        if (!a || !b) continue
        const dist =
          Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) +
          Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2)
        if (dist < bestDist) {
          bestDist = dist
          best = editor
        }
      } catch {
        /* ignore */
      }
    }
    return best
  }

  function applyHtml(editor, html) {
    editor.setData(html || '')
    if (!html) {
      try {
        const left = String(editor.getData?.() || '')
          .replace(/<[^>]+>/g, '')
          .replace(/&nbsp;/gi, ' ')
          .trim()
        if (left) {
          editor.model.change((writer) => {
            const root = editor.model.document.getRoot()
            if (root) writer.remove(writer.createRangeIn(root))
          })
        }
      } catch {
        try {
          editor.setData('')
        } catch {
          /* ignore */
        }
      }
    }
    try {
      if (typeof editor.updateSourceElement === 'function') editor.updateSourceElement()
    } catch {
      /* ignore */
    }
    try {
      const root =
        editor.ui?.getEditableElement?.() ||
        editor.editing?.view?.getDomRoot?.() ||
        null
      if (root instanceof Element) {
        root.dispatchEvent(new Event('input', { bubbles: true }))
        root.dispatchEvent(new Event('change', { bubbles: true }))
        root.dispatchEvent(new Event('blur', { bubbles: true }))
      }
    } catch {
      /* ignore */
    }
    return true
  }

  function writeToElement(el, html) {
    const editor = findCkeditor(el)
    if (!editor) return false
    try {
      return applyHtml(editor, html)
    } catch {
      return false
    }
  }

  function onWrite(ev) {
    const el = ev.target
    if (!(el instanceof Element)) return
    const html = el.getAttribute('data-padder-html') || ''
    const ok = writeToElement(el, html)
    el.setAttribute('data-padder-wrote', ok ? '1' : '0')
  }

  function onMessage(ev) {
    const data = ev.data
    if (!data || data.type !== 'padder-ck-write') return
    const marker = typeof data.marker === 'string' ? data.marker : ''
    if (!marker) return
    const el = document.querySelector(`[data-padder-target="${CSS.escape(marker)}"]`)
    if (!(el instanceof Element)) {
      window.postMessage({ type: 'padder-ck-wrote', marker, ok: false }, '*')
      return
    }
    const html = typeof data.html === 'string' ? data.html : ''
    const ok = writeToElement(el, html)
    el.setAttribute('data-padder-wrote', ok ? '1' : '0')
    window.postMessage({ type: 'padder-ck-wrote', marker, ok }, '*')
  }

  window.__padderFormMainHandler = onWrite
  window.__padderFormMainMsg = onMessage
  window.__padderCkWrite = writeToElement
  document.addEventListener('padder-write-host-field', onWrite, true)
  window.addEventListener('message', onMessage, true)
})()
