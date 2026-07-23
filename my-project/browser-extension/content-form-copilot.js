/**
 * Form-field copilot: J badge → expanded editor under the question (not a blocking modal).
 * Drafts restore into the form after reload even when the host site does not save.
 */
;(() => {
  if (window.__jocumentFormCopilot) return
  window.__jocumentFormCopilot = true

  const HOST_ATTR = 'data-jocument-form-copilot'
  const BADGE_HOST_ID = 'jocument-form-copilot-host'
  const PANEL_HOST_ID = 'jocument-form-copilot-panel'
  const PHONE_CUES = /\b(phone|mobile|cell|fax|tel)\b/i
  const EMAIL_CUES = /\b(e-?mail|email\s*address|emailaddress|user_?email)\b/i
  const EMAIL_HOST =
    /(^|\.)(outlook\.(office|live|cloud)\.|office\.com|mail\.google\.com|gmail\.com|mail\.yahoo\.com|proton\.me|icloud\.com)/i

  /** @type {WeakMap<Element, HTMLElement>} */
  const badgeByField = new WeakMap()
  /** @type {Set<HTMLElement>} */
  const allBadges = new Set()
  /** @type {WeakSet<Element>} */
  const restoredFields = new WeakSet()
  /** @type {WeakMap<Element, Record<string, string>>} */
  const coveredStyleBackup = new WeakMap()
  /** @type {Element | null} */
  let activeField = null
  /** @type {{ field: Element, fieldKey: string, isEmail: boolean, label: string } | null} */
  let panelTarget = null
  let dirtyCloseText = null
  let mirrorTimer = null
  /** User-resized panel size (persists while page open). Editor column only. */
  let panelSize = { w: 0, h: 0 }
  let resizeState = null
  let autoOpenedFor = null
  /** Cursor-style agent sidebar attached to the right of the editor panel. */
  let agentSidebarOpen = false
  let agentSidebarWidth = 280
  /** Ignore outside-clicks briefly after open/resize so layout shifts don't dismiss the panel. */
  let suppressOutsideCloseUntil = 0
  /** @type {HTMLElement | null} */
  let spacerEl = null
  /** @type {Element | null} */
  let spacerAnchor = null

  function bumpOutsideCloseSuppress(ms = 800) {
    suppressOutsideCloseUntil = Date.now() + ms
  }

  function isEditorDocumentPage() {
    try {
      return /\/document\/[0-9a-f-]{8,}/i.test(location.pathname)
    } catch {
      return false
    }
  }

  function attr(el, name) {
    try {
      return (el.getAttribute?.(name) || '').trim()
    } catch {
      return ''
    }
  }

  function nearbyLabelText(el) {
    const parts = []
    const push = (t) => {
      const s = (t || '').replace(/\s+/g, ' ').trim()
      if (s && s.length < 240) parts.push(s)
    }

    push(attr(el, 'aria-label'))
    push(attr(el, 'placeholder'))
    push(attr(el, 'name'))
    push(attr(el, 'id'))
    push(attr(el, 'autocomplete'))

    const labelledBy = attr(el, 'aria-labelledby')
    if (labelledBy) {
      for (const id of labelledBy.split(/\s+/)) {
        const lab = document.getElementById(id)
        if (lab) push(lab.textContent)
      }
    }

    if (el.id) {
      try {
        const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
        if (lab) push(lab.textContent)
      } catch {
        /* ignore */
      }
    }

    const parentLabel = el.closest?.('label')
    if (parentLabel) push(parentLabel.textContent)

    let node = el.parentElement
    for (let depth = 0; depth < 5 && node; depth++) {
      const prev = node.previousElementSibling
      if (prev) {
        const tag = prev.tagName?.toLowerCase?.() || ''
        if (
          tag === 'label' ||
          tag === 'legend' ||
          tag === 'span' ||
          tag === 'p' ||
          tag === 'div' ||
          /^h[1-6]$/.test(tag)
        ) {
          push(prev.textContent)
        }
      }
      // Google Forms: question title often in a sibling heading-like node
      const q = node.querySelector?.(
        '[role="heading"], .freebirdFormviewerComponentsQuestionBaseTitle, [class*="QuestionTitle"]',
      )
      if (q && !q.contains(el)) push(q.textContent)
      node = node.parentElement
    }

    return parts.filter(Boolean).join(' ')
  }

  function fieldMetaText(el) {
    return nearbyLabelText(el)
  }

  function shortDomPath(el) {
    const parts = []
    let cur = el
    let depth = 0
    while (cur && cur.nodeType === 1 && depth < 5) {
      const tag = cur.tagName?.toLowerCase?.() || 'n'
      const name = attr(cur, 'name')
      const id = attr(cur, 'id')
      let seg = tag
      if (id) seg += `#${id.slice(0, 40)}`
      else if (name) seg += `[name=${name.slice(0, 40)}]`
      parts.unshift(seg)
      cur = cur.parentElement
      depth++
    }
    return parts.join('>')
  }

  function stableFieldKey(el) {
    const name = attr(el, 'name')
    const id = attr(el, 'id')
    const aria = attr(el, 'aria-label')
    const local = name || id || aria || shortDomPath(el)
    return `${location.origin}|${location.pathname}|${local}`
  }

  function pagePrefix() {
    return `${location.origin}|${location.pathname}|`
  }

  function fieldLabel(el) {
    const aria = attr(el, 'aria-label')
    if (aria && aria.toLowerCase() !== 'your answer') return aria.slice(0, 120)

    // Prefer a nearby question heading over generic "Your answer"
    let node = el.parentElement
    for (let depth = 0; depth < 6 && node; depth++) {
      const q = node.querySelector?.(
        '[role="heading"], .freebirdFormviewerComponentsQuestionBaseTitle, [class*="QuestionTitle"]',
      )
      if (q && !q.contains(el)) {
        const t = (q.textContent || '').replace(/\s+/g, ' ').trim()
        if (t) return t.slice(0, 120)
      }
      const prev = node.previousElementSibling
      if (prev) {
        const t = (prev.textContent || '').replace(/\s+/g, ' ').trim()
        if (t && t.length > 1 && t.toLowerCase() !== 'your answer') {
          return t.slice(0, 120)
        }
      }
      node = node.parentElement
    }

    const near = nearbyLabelText(el)
    const first = near.split(/\s{2,}|\n/)[0] || near
    if (first && first.length > 1) return first.slice(0, 120)
    const ph = attr(el, 'placeholder')
    if (ph) return ph.slice(0, 120)
    return el.tagName?.toLowerCase?.() || 'field'
  }

  function isEmailField(el) {
    if (!(el instanceof HTMLInputElement)) return false
    const type = (el.type || '').toLowerCase()
    if (type === 'email') return true
    const meta = fieldMetaText(el)
    const ac = attr(el, 'autocomplete').toLowerCase()
    if (ac === 'email' || ac.includes('email')) return true
    if (EMAIL_CUES.test(meta)) return true
    const nid = `${attr(el, 'name')} ${attr(el, 'id')}`.toLowerCase()
    return /\bemail\b/.test(nid) || nid.includes('e-mail')
  }

  function isEmailHost() {
    try {
      return EMAIL_HOST.test(location.hostname) || /outlook/i.test(location.hostname)
    } catch {
      return false
    }
  }

  /** Outlook / Gmail / etc. message body — treat as email writing surface. */
  function isEmailComposeBody(el) {
    if (!(el instanceof HTMLElement)) return false
    if (!el.isContentEditable && attr(el, 'role').toLowerCase() !== 'textbox') {
      return false
    }
    if (!isEmailHost()) {
      // Also catch generic compose: aria-label / class hints
      const meta = `${attr(el, 'aria-label')} ${attr(el, 'class')} ${el.id || ''}`
      if (!/\b(message\s*body|mail\s*body|compose|editor)\b/i.test(meta)) return false
    }
    const rect = el.getBoundingClientRect()
    // Body editors are large
    if (rect.width < 200 || rect.height < 80) return false
    // Prefer outermost editing host
    const parentEdit = el.parentElement?.closest?.(
      '[contenteditable="true"], [contenteditable=""], [role="textbox"]',
    )
    if (parentEdit && parentEdit !== el && parentEdit.getBoundingClientRect().height >= rect.height) {
      return false
    }
    return true
  }

  function shouldAutoOpen(el) {
    return isEmailField(el) || isEmailComposeBody(el)
  }

  function isExcludedInput(el) {
    if (!(el instanceof HTMLInputElement)) return false
    const type = (el.type || 'text').toLowerCase()
    if (
      [
        'password',
        'search',
        'tel',
        'number',
        'hidden',
        'checkbox',
        'radio',
        'file',
        'submit',
        'button',
        'reset',
        'image',
        'range',
        'color',
        'date',
        'datetime-local',
        'month',
        'week',
        'time',
        'url',
      ].includes(type)
    ) {
      return true
    }
    // Phone-ish text fields
    if (PHONE_CUES.test(fieldMetaText(el))) return true
    return false
  }

  /** Writable form surfaces we help save across reloads. */
  function isEligibleField(el) {
    if (!el || el.nodeType !== 1) return false
    if (isEditorDocumentPage()) return false
    if (el.closest?.(`#${BADGE_HOST_ID}, #${PANEL_HOST_ID}`)) return false
    if (el.hasAttribute?.(HOST_ATTR)) return false

    if (isEmailComposeBody(el)) return true

    if (el instanceof HTMLInputElement) {
      if (isExcludedInput(el)) return false
      if (isEmailField(el)) return true
      const type = (el.type || 'text').toLowerCase()
      if (type !== 'text' && type !== '') return false
      const rect = el.getBoundingClientRect()
      return rect.width >= 80 && rect.height >= 18
    }

    if (el instanceof HTMLTextAreaElement) {
      if (el.disabled || el.readOnly) return false
      const rect = el.getBoundingClientRect()
      return rect.width >= 40 && rect.height >= 24
    }

    if (el instanceof HTMLElement && el.isContentEditable) {
      if (el.closest('[contenteditable="false"]')) return false
      const parentEdit = el.parentElement?.closest?.(
        '[contenteditable="true"], [contenteditable=""]',
      )
      if (parentEdit && parentEdit !== el) return false
      const rect = el.getBoundingClientRect()
      return rect.width >= 100 && rect.height >= 40
    }

    if (el instanceof HTMLElement && attr(el, 'role').toLowerCase() === 'textbox') {
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return false
      const rect = el.getBoundingClientRect()
      return rect.width >= 100 && rect.height >= 40
    }

    return false
  }

  function resolveFieldFromEventTarget(t) {
    if (!(t instanceof Element)) return null
    if (isEligibleField(t)) return t
    const nested =
      t.closest?.(
        'textarea, input, [contenteditable="true"], [contenteditable=""], [role="textbox"]',
      ) || null
    if (nested && isEligibleField(nested)) return nested
    return null
  }

  function readFieldText(el) {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      return el.value || ''
    }
    if (el instanceof HTMLElement) {
      return (el.innerText || el.textContent || '').replace(/\u00a0/g, ' ')
    }
    return ''
  }

  function writeFieldText(el, text, isEmail) {
    const value = isEmail ? String(text).replace(/\s+/g, ' ').trim() : String(text)
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const proto =
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype
      const desc = Object.getOwnPropertyDescriptor(proto, 'value')
      if (desc?.set) desc.set.call(el, value)
      else el.value = value
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }),
      )
      el.dispatchEvent(new Event('change', { bubbles: true }))
      return
    }
    if (el instanceof HTMLElement) {
      const html = value
        .split('\n')
        .map((line) => {
          const escaped = line
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
          return `<p>${escaped || '<br>'}</p>`
        })
        .join('')
      el.innerHTML = html || '<p><br></p>'
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }),
      )
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }

  function ensureBadgeHost() {
    let host = document.getElementById(BADGE_HOST_ID)
    if (host) return host
    host = document.createElement('div')
    host.id = BADGE_HOST_ID
    host.setAttribute(HOST_ATTR, '1')
    host.style.cssText =
      'position:fixed;z-index:2147483645;pointer-events:none;top:0;left:0;width:0;height:0;overflow:visible;'
    ;(document.documentElement || document.body).appendChild(host)
    return host
  }

  function createBadgeButton(field) {
    const host = ensureBadgeHost()
    const wrap = document.createElement('div')
    wrap.setAttribute(HOST_ATTR, '1')
    wrap.style.cssText =
      'position:fixed;pointer-events:auto;width:26px;height:26px;z-index:2147483645;'

    const shadow = wrap.attachShadow({ mode: 'closed' })
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.title = 'Expand in Jocument (saves across reload)'
    btn.setAttribute('aria-label', 'Open Jocument form editor')
    btn.textContent = 'J'
    const style = document.createElement('style')
    style.textContent = `
      button {
        width: 26px; height: 26px; border-radius: 7px;
        border: 1px solid rgba(15,23,42,0.14);
        background: #1a1a1a; color: #f5f5f0;
        font: 700 12px/1 Georgia, serif; cursor: pointer;
        box-shadow: 0 1px 4px rgba(0,0,0,0.16);
        display: grid; place-items: center; padding: 0;
      }
      button:hover { filter: brightness(1.1); }
    `
    shadow.appendChild(style)
    shadow.appendChild(btn)
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openPanel(field)
    })
    host.appendChild(wrap)
    badgeByField.set(field, wrap)
    allBadges.add(wrap)
    return wrap
  }

  function positionBadge(field, badge) {
    const rect = field.getBoundingClientRect()
    if (rect.width < 8 || rect.height < 8) {
      badge.style.display = 'none'
      return
    }
    badge.style.display = 'block'
    badge.style.top = `${Math.min(window.innerHeight - 32, Math.max(4, rect.bottom - 30))}px`
    badge.style.left = `${Math.min(window.innerWidth - 32, Math.max(4, rect.right - 30))}px`
  }

  function hideOtherBadges(keepField) {
    for (const badge of allBadges) {
      const keep = keepField && badgeByField.get(keepField) === badge
      if (!keep) badge.style.display = 'none'
    }
  }

  function showBadgeFor(field) {
    if (!isEligibleField(field)) return false
    let badge = badgeByField.get(field)
    if (!badge) badge = createBadgeButton(field)
    activeField = field
    hideOtherBadges(field)
    positionBadge(field, badge)
    return true
  }

  function coverField(field) {
    if (!(field instanceof HTMLElement)) return
    if (coveredStyleBackup.has(field)) return
    coveredStyleBackup.set(field, {
      visibility: field.style.visibility || '',
      caretColor: field.style.caretColor || '',
      color: field.style.color || '',
      WebkitTextFillColor: field.style.webkitTextFillColor || '',
    })
    // Keep layout, hide glyphs so we don't see double
    field.style.visibility = 'hidden'
  }

  function uncoverField(field) {
    if (!(field instanceof HTMLElement)) return
    const bak = coveredStyleBackup.get(field)
    if (!bak) return
    field.style.visibility = bak.visibility
    field.style.caretColor = bak.caretColor
    field.style.color = bak.color
    field.style.webkitTextFillColor = bak.WebkitTextFillColor
    coveredStyleBackup.delete(field)
  }

  function findQuestionBlock(field) {
    let el = field instanceof Element ? field : null
    for (let i = 0; i < 10 && el; i++) {
      const role = attr(el, 'role').toLowerCase()
      if (role === 'listitem') return el
      const cls = typeof el.className === 'string' ? el.className : ''
      if (
        /ItemItem|QuestionBase|form-field|field-wrapper|FsFlatFormField|ttd-field/i.test(
          cls,
        )
      ) {
        return el
      }
      el = el.parentElement
    }
    return field.parentElement || field
  }

  function removeSpacer() {
    if (spacerEl?.parentNode) spacerEl.parentNode.removeChild(spacerEl)
    spacerEl = null
    spacerAnchor = null
  }

  function updateSpacer(field, panelHeight) {
    const rect = field.getBoundingClientRect()
    const overflow = Math.max(0, Math.ceil(panelHeight - rect.height))
    const block = findQuestionBlock(field)
    if (!block || !(block instanceof HTMLElement)) {
      removeSpacer()
      return
    }
    if (!spacerEl || spacerAnchor !== block) {
      removeSpacer()
      spacerEl = document.createElement('div')
      spacerEl.id = 'jocument-form-spacer'
      spacerEl.setAttribute(HOST_ATTR, '1')
      spacerEl.setAttribute('aria-hidden', 'true')
      spacerEl.style.cssText =
        'display:block;width:100%;pointer-events:none;margin:0;padding:0;border:0;'
      if (block.parentNode) {
        block.parentNode.insertBefore(spacerEl, block.nextSibling)
      } else {
        block.after?.(spacerEl)
      }
      spacerAnchor = block
    }
    spacerEl.style.height = `${overflow}px`
  }

  function ensurePanel() {
    let host = document.getElementById(PANEL_HOST_ID)
    if (host) return host

    host = document.createElement('div')
    host.id = PANEL_HOST_ID
    host.setAttribute(HOST_ATTR, '1')
    host.style.cssText =
      'position:fixed;z-index:2147483646;display:none;flex-direction:column;' +
      'background:#fbfaf7;border:1px solid #d9d3c8;border-radius:10px;' +
      'box-shadow:0 12px 40px rgba(15,23,42,0.2);overflow:hidden;min-width:200px;min-height:120px;'

    const frame = document.createElement('iframe')
    frame.id = 'jocument-form-editor-frame'
    frame.title = 'Jocument form editor'
    frame.allow = 'clipboard-write'
    frame.style.cssText = 'flex:1;width:100%;border:0;background:#fbfaf7;min-height:0;'
    frame.src = chrome.runtime.getURL('form-editor.html')
    frame.addEventListener('load', () => postInitToFrame())

    const handle = document.createElement('div')
    handle.setAttribute(HOST_ATTR, '1')
    handle.title = 'Drag to resize'
    handle.style.cssText =
      'position:absolute;right:0;bottom:0;width:18px;height:18px;cursor:nwse-resize;' +
      'background:linear-gradient(135deg,transparent 50%,#bbb 50%,#bbb 60%,transparent 60%,' +
      'transparent 70%,#bbb 70%,#bbb 80%,transparent 80%);z-index:2;'

    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const rect = host.getBoundingClientRect()
      const agentExtra = agentSidebarOpen ? agentSidebarWidth : 0
      resizeState = {
        startX: e.clientX,
        startY: e.clientY,
        startW: Math.max(200, rect.width - agentExtra),
        startH: rect.height,
      }
      handle.setPointerCapture?.(e.pointerId)
    })

    host.appendChild(frame)
    host.appendChild(handle)
    ;(document.documentElement || document.body).appendChild(host)

    window.addEventListener('pointermove', (e) => {
      if (!resizeState || !panelTarget) return
      const dw = e.clientX - resizeState.startX
      const dh = e.clientY - resizeState.startY
      const agentExtra = agentSidebarOpen ? agentSidebarWidth : 0
      const maxW = window.innerWidth - 16 - agentExtra
      const maxH = window.innerHeight - 16
      panelSize.w = Math.min(maxW, Math.max(200, resizeState.startW + dw))
      panelSize.h = Math.min(maxH, Math.max(120, resizeState.startH + dh))
      applyPanelBox(panelTarget.field)
    })
    window.addEventListener('pointerup', () => {
      resizeState = null
    })

    document.addEventListener(
      'pointerdown',
      (ev) => {
        if (!panelTarget) return
        if (Date.now() < suppressOutsideCloseUntil) return
        const t = ev.target
        if (!(t instanceof Node)) return
        if (host.contains(t)) return
        // Clicks on the editor iframe element itself (or its chrome) must not dismiss
        if (t instanceof Element) {
          if (t.id === 'jocument-form-editor-frame' || t.closest?.('#jocument-form-editor-frame')) {
            return
          }
          if (t.closest?.(`[${HOST_ATTR}]`)) return
        }
        if (panelTarget.field === t || panelTarget.field.contains?.(t)) return
        closePanel(true)
      },
      true,
    )

    return host
  }

  function applyPanelBox(field) {
    const host = ensurePanel()
    const rect = field.getBoundingClientRect()
    const margin = 8
    const agentExtra = agentSidebarOpen ? agentSidebarWidth : 0
    // Hug the field — only grow if user resized or email compose needs room
    let editorW = panelSize.w || rect.width
    let height = panelSize.h || Math.max(rect.height, 120)
    // Widen for agent; keep height stable to avoid huge spacer/layout thrash on the host form
    if (agentSidebarOpen) {
      height = Math.max(height, Math.min(panelSize.h || 280, 360))
    }
    editorW = Math.min(
      window.innerWidth - margin * 2 - agentExtra,
      Math.max(200, editorW),
    )
    let width = editorW + agentExtra
    height = Math.min(window.innerHeight - margin * 2, Math.max(120, height))

    let left = rect.left
    let top = rect.top
    if (left + width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - width - margin)
    }
    // Prefer sticking to the field top (no gap under the question label)
    if (top + height > window.innerHeight - margin) {
      // Keep top anchored to field when possible; shrink instead of jumping up
      height = Math.max(120, window.innerHeight - margin - top)
    }
    left = Math.max(margin, left)
    top = Math.max(0, top)

    host.style.display = 'flex'
    host.style.width = `${width}px`
    host.style.height = `${height}px`
    host.style.left = `${left}px`
    host.style.top = `${top}px`

    updateSpacer(field, height)
  }

  function positionPanel(field) {
    applyPanelBox(field)
  }

  function isGoogleDocsHost() {
    try {
      return /(^|\.)docs\.google\.com$/i.test(location.hostname)
    } catch {
      return false
    }
  }

  function isLongFormSurface(field) {
    if (isGoogleDocsHost()) return true
    if (isEmailComposeBody(field)) return true
    if (field instanceof HTMLTextAreaElement) {
      const rows = Number(field.rows) || 0
      if (rows >= 4) return true
      const h = field.getBoundingClientRect().height
      if (h >= 100) return true
    }
    return false
  }

  function defaultPanelSize(field) {
    const rect = field.getBoundingClientRect()
    const margin = 16
    const maxW = window.innerWidth - margin * 2
    const maxH = window.innerHeight - margin * 2
    const longForm = isLongFormSurface(field)
    const email = isEmailComposeBody(field)
    const docs = isGoogleDocsHost()

    let w = rect.width
    let h = rect.height

    if (docs) {
      w = Math.min(maxW, Math.max(rect.width, Math.min(760, maxW)))
      h = Math.min(maxH, Math.max(Math.floor(window.innerHeight * 0.58), 440))
    } else if (email) {
      w = Math.min(maxW, Math.max(rect.width, 480))
      h = Math.min(maxH, Math.max(rect.height, 360))
    } else if (longForm) {
      w = Math.min(maxW, Math.max(rect.width, 360))
      h = Math.min(maxH, Math.max(rect.height, 360))
    } else {
      w = Math.min(maxW, Math.max(rect.width, 280))
      h = Math.min(maxH, Math.max(rect.height, 260))
    }

    return { w, h }
  }

  function openPanel(field) {
    if (!isEligibleField(field)) return
    if (panelTarget?.field === field) {
      positionPanel(field)
      return
    }
    if (panelTarget) {
      uncoverField(panelTarget.field)
      removeSpacer()
    }

    const isEmail = isEmailField(field) || isEmailComposeBody(field)
    const fieldKey = stableFieldKey(field)
    const label = fieldLabel(field)
    panelTarget = { field, fieldKey, isEmail, label }
    dirtyCloseText = readFieldText(field)
    agentSidebarOpen = false
    bumpOutsideCloseSuppress(600)

    panelSize = defaultPanelSize(field)

    ensurePanel()
    coverField(field)
    hideOtherBadges(null)
    const badge = badgeByField.get(field)
    if (badge) badge.style.display = 'none'
    positionPanel(field)
    postInitToFrame()
  }

  function postInitToFrame() {
    const frame = document.getElementById('jocument-form-editor-frame')
    if (!frame?.contentWindow || !panelTarget) return
    const { field, fieldKey, isEmail, label } = panelTarget
    frame.contentWindow.postMessage(
      {
        type: 'JOCUMENT_FORM_INIT',
        fieldKey,
        isEmail,
        label,
        hostname: location.hostname,
        pageUrl: location.href,
        pageTitle: document.title || '',
        initialText: readFieldText(field),
        layout: 'expanded',
      },
      '*',
    )
  }

  function closePanel(applyIfDirty) {
    if (applyIfDirty && panelTarget && dirtyCloseText != null) {
      writeFieldText(panelTarget.field, dirtyCloseText, panelTarget.isEmail)
      void persistDraft(panelTarget, dirtyCloseText)
    }
    if (panelTarget) uncoverField(panelTarget.field)
    removeSpacer()
    const host = document.getElementById(PANEL_HOST_ID)
    if (host) host.style.display = 'none'
    const field = panelTarget?.field || null
    panelTarget = null
    dirtyCloseText = null
    autoOpenedFor = null
    agentSidebarOpen = false
    if (field) showBadgeFor(field)
    else if (activeField) showBadgeFor(activeField)
  }

  function persistDraft(target, text) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'SAVE_FORM_DRAFT',
            fieldKey: target.fieldKey,
            plaintext: text,
            label: target.label,
            hostname: location.hostname,
            title: `Form · ${location.hostname} · ${target.label}`.slice(0, 120),
          },
          () => {
            void chrome.runtime.lastError
            resolve()
          },
        )
      } catch {
        resolve()
      }
    })
  }

  function scheduleMirror(text) {
    if (mirrorTimer) clearTimeout(mirrorTimer)
    mirrorTimer = setTimeout(() => {
      if (!panelTarget) return
      // Field is covered — still write so Done/reload stay correct
      writeFieldText(panelTarget.field, text, panelTarget.isEmail)
      void persistDraft(panelTarget, text)
    }, 200)
  }

  function onFieldActivate(field) {
    if (!field) return
    showBadgeFor(field)
    if (!shouldAutoOpen(field)) return
    if (panelTarget?.field === field) return
    if (autoOpenedFor === field) return
    autoOpenedFor = field
    setTimeout(() => openPanel(field), 50)
  }

  function collectEligibleFields(root) {
    /** @type {Element[]} */
    const out = []
    const nodes = root.querySelectorAll(
      'textarea, input, [contenteditable="true"], [contenteditable=""], [role="textbox"]',
    )
    nodes.forEach((n) => {
      if (isEligibleField(n)) out.push(n)
    })
    return out
  }

  function restoreDrafts() {
    try {
      chrome.runtime.sendMessage(
        { type: 'GET_FORM_DRAFTS_FOR_PAGE', pagePrefix: pagePrefix() },
        (resp) => {
          if (chrome.runtime.lastError || !resp?.ok || !resp.drafts) return
          const drafts = resp.drafts
          const fields = collectEligibleFields(document)
          for (const field of fields) {
            if (restoredFields.has(field)) continue
            const key = stableFieldKey(field)
            const draft = drafts[key]
            if (!draft?.plaintext) continue
            const current = readFieldText(field).trim()
            // Only fill empty fields so we don't clobber in-progress typing
            if (current) {
              restoredFields.add(field)
              continue
            }
            writeFieldText(field, draft.plaintext, isEmailField(field))
            restoredFields.add(field)
            showBadgeFor(field)
          }
        },
      )
    } catch {
      /* ignore */
    }
  }

  window.addEventListener('message', (ev) => {
    const data = ev.data
    if (!data || typeof data !== 'object') return

    if (data.type === 'JOCUMENT_FORM_READY') {
      postInitToFrame()
      return
    }

    if (data.type === 'JOCUMENT_FORM_APPLY') {
      if (!panelTarget) return
      const text = typeof data.text === 'string' ? data.text : ''
      writeFieldText(panelTarget.field, text, panelTarget.isEmail)
      dirtyCloseText = text
      void persistDraft(panelTarget, text)
      if (data.close) closePanel(false)
      return
    }

    if (data.type === 'JOCUMENT_FORM_DIRTY') {
      if (typeof data.text === 'string') {
        dirtyCloseText = data.text
        scheduleMirror(data.text)
      }
      return
    }

    if (data.type === 'JOCUMENT_FORM_CLOSE') {
      closePanel(data.apply !== false)
      return
    }

    if (data.type === 'JOCUMENT_FORM_AGENT_LAYOUT') {
      agentSidebarOpen = Boolean(data.open)
      if (typeof data.agentWidth === 'number' && data.agentWidth > 120) {
        agentSidebarWidth = Math.min(420, Math.max(200, data.agentWidth))
      }
      bumpOutsideCloseSuppress(900)
      if (panelTarget) positionPanel(panelTarget.field)
    }
  })

  document.addEventListener(
    'focusin',
    (ev) => {
      const field = resolveFieldFromEventTarget(ev.target)
      if (field) onFieldActivate(field)
    },
    true,
  )

  document.addEventListener(
    'pointerdown',
    (ev) => {
      const field = resolveFieldFromEventTarget(ev.target)
      if (field) onFieldActivate(field)
    },
    true,
  )

  window.addEventListener(
    'scroll',
    () => {
      if (activeField && badgeByField.get(activeField)) {
        positionBadge(activeField, badgeByField.get(activeField))
      }
      if (panelTarget) positionPanel(panelTarget.field)
    },
    true,
  )
  window.addEventListener('resize', () => {
    if (activeField && badgeByField.get(activeField)) {
      positionBadge(activeField, badgeByField.get(activeField))
    }
    if (panelTarget) positionPanel(panelTarget.field)
  })

  const mo = new MutationObserver(() => {
    restoreDrafts()
    const ae = document.activeElement
    const field = resolveFieldFromEventTarget(ae)
    if (field) showBadgeFor(field)
  })
  try {
    mo.observe(document.documentElement, { childList: true, subtree: true })
  } catch {
    /* ignore */
  }

  // Initial restore (after SPA paint)
  setTimeout(restoreDrafts, 300)
  setTimeout(restoreDrafts, 1200)
  setTimeout(restoreDrafts, 3000)

  chrome.runtime?.onMessage?.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'PING_FORM_COPILOT') {
      sendResponse({
        ok: true,
        href: location.href,
        frame: window === window.top ? 'top' : 'iframe',
      })
      return true
    }
    return false
  })

  try {
    chrome.runtime?.sendMessage?.(
      {
        type: 'FORM_COPILOT_READY',
        href: location.href,
        frame: window === window.top ? 'top' : 'iframe',
      },
      () => {
        void chrome.runtime.lastError
      },
    )
  } catch {
    /* ignore */
  }
})()
