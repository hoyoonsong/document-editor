/**
 * Page world (not the extension's isolated world). CKEditor keeps the answer
 * in its own model — writing innerHTML never updates Common App's word count
 * or the saved answer. This listens for a DOM event and calls setData.
 */
;(() => {
  const VERSION = 1
  if (window.__padderFormMainVersion === VERSION) return
  if (typeof window.__padderFormMainHandler === 'function') {
    document.removeEventListener('padder-write-host-field', window.__padderFormMainHandler, true)
  }
  window.__padderFormMainVersion = VERSION

  function add(nodes, el) {
    if (el && el.nodeType === 1 && !nodes.includes(el)) nodes.push(el)
  }

  function findCkeditor(el) {
    const nodes = []
    add(nodes, el)
    if (el.closest) add(nodes, el.closest('.ck-editor__editable'))
    const scope = (el.closest && el.closest('ca-ckeditor, .ck-editor')) || el
    add(nodes, scope)
    if (scope.querySelectorAll) {
      scope.querySelectorAll('.ck-editor__editable').forEach((node) => add(nodes, node))
    }
    for (const node of nodes) {
      const editor = node.ckeditorInstance
      if (editor && typeof editor.setData === 'function') return editor
    }
    return null
  }

  function onWrite(ev) {
    const el = ev.target
    if (!(el instanceof Element)) return
    const html = el.getAttribute('data-padder-html') || ''
    const editor = findCkeditor(el)
    if (!editor) {
      el.setAttribute('data-padder-wrote', '0')
      return
    }
    try {
      editor.setData(html)
      el.setAttribute('data-padder-wrote', '1')
    } catch {
      el.setAttribute('data-padder-wrote', '0')
    }
  }

  window.__padderFormMainHandler = onWrite
  document.addEventListener('padder-write-host-field', onWrite, true)
})()
