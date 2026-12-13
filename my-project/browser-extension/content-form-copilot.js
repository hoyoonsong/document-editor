/**
 * Form-field copilot: panda badge → expanded editor under the question (not a blocking modal).
 * Drafts restore into the form after reload even when the host site does not save.
 */
;(() => {
  // Tie the install guard to this extension id so a Reload on chrome://extensions
  // can re-inject after the previous content-script context dies.
  let extId = ''
  try {
    extId = chrome?.runtime?.id || ''
  } catch {
    extId = ''
  }
  if (!extId) return
  if (window.__jocumentFormCopilotId === extId) return
  window.__jocumentFormCopilotId = extId
  window.__jocumentFormCopilot = true

  const HOST_ATTR = 'data-jocument-form-copilot'
  const BADGE_HOST_ID = 'jocument-form-copilot-host'
  const PANEL_HOST_ID = 'jocument-form-copilot-panel'
  const AUTOFILL_HOST_ID = 'jocument-padder-autofill'
  const PHONE_CUES = /\b(phone|mobile|cell|fax|tel)\b/i
  const EMAIL_CUES = /\b(e-?mail|email\s*address|emailaddress|user_?email)\b/i
  const EMAIL_HOST =
    /(^|\.)(outlook\.(office|live|cloud)\.|office\.com|mail\.google\.com|gmail\.com|mail\.yahoo\.com|proton\.me|icloud\.com)/i
  const FIELD_SEL =
    'textarea, input, [contenteditable="true"], [contenteditable=""], [role="textbox"]'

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
  /** Cursor-style agent sidebar attached to the right of the editor panel. */
  let agentSidebarOpen = false
  let agentSidebarWidth = 280
  /** Comments rail attached to the left of the editor panel. */
  let commentsSidebarOpen = false
  let commentsSidebarWidth = 240
  /** Ignore outside-clicks briefly after open/resize so layout shifts don't dismiss the panel. */
  let suppressOutsideCloseUntil = 0
  /** Wave at most once a minute, not on every field click. */
  const HELLO_GAP_MS = 60 * 1000
  let lastHelloAt = 0
  /** @type {HTMLElement | null} */
  let spacerEl = null
  /** @type {Element | null} */
  let spacerAnchor = null
  /** True after the form-editor iframe posts JOCUMENT_FORM_READY. */
  let frameReady = false
  /** @type {ReturnType<typeof setTimeout> | null} */
  let frameReadyWatchdog = null
  let frameRecreateAttempts = 0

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

  function isPromptLikeLabel(text) {
    const t = String(text || '').trim()
    if (!t) return true
    // Placeholders / instructions — not field titles.
    if (
      /^(type|enter|write|tell us|describe|share|please)\b/i.test(t) ||
      /\bhere\.\.\.\s*$/i.test(t) ||
      (t.length > 48 && /\.\.\.$/.test(t))
    ) {
      return true
    }
    return false
  }

  function nearbyLabelText(el) {
    const parts = []
    const push = (t) => {
      const s = (t || '').replace(/\s+/g, ' ').trim()
      if (s && s.length < 240) parts.push(s)
    }

    push(attr(el, 'aria-label'))
    // Intentionally skip placeholder — it pollutes titles
    // ("Write your personal statement here..." + "Personal Statement").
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

  /** @type {WeakMap<Element, string>} */
  const fieldKeyCache = new WeakMap()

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
      // Sibling index so three identical "Long Answer" boxes don't share a key.
      if (cur.parentElement) {
        const kids = [...cur.parentElement.children].filter(
          (c) => c.tagName === cur.tagName,
        )
        if (kids.length > 1) {
          seg += `:nth(${kids.indexOf(cur)})`
        }
      }
      parts.unshift(seg)
      cur = cur.parentElement
      depth++
    }
    return parts.join('>')
  }

  function fieldIdentity(el) {
    const name = attr(el, 'name')
    const id = attr(el, 'id')
    const aria = attr(el, 'aria-label')
    return name || id || aria || shortDomPath(el)
  }

  function listEligibleInDocument() {
    /** @type {Element[]} */
    const out = []
    document.querySelectorAll(FIELD_SEL).forEach((n) => {
      if (isEligibleField(n)) out.push(n)
    })
    return out
  }

  function stableFieldKey(el) {
    const cached = fieldKeyCache.get(el)
    if (cached) return cached
    const identity = fieldIdentity(el)
    const all = listEligibleInDocument()
    let sameIdx = 0
    for (const f of all) {
      if (f === el) break
      if (fieldIdentity(f) === identity) sameIdx++
    }
    const key = `${location.origin}|${location.pathname}|${identity}|#${sameIdx}`
    fieldKeyCache.set(el, key)
    return key
  }

  function pagePrefix() {
    return `${location.origin}|${location.pathname}|`
  }

  function pagePathname() {
    try {
      return location.pathname || '/'
    } catch {
      return '/'
    }
  }

  const QUESTION_HEADING_SEL =
    '[role="heading"], .freebirdFormviewerComponentsQuestionBaseTitle, [class*="QuestionTitle"]'

  function cleanFieldLabel(raw) {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .replace(/\*+\s*$/g, '')
      .trim()
      .slice(0, 120)
  }

  /** Full question prompt. Do not chop it — long titles were saved as "Answer". */
  function cleanQuestionTitle(raw) {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .replace(/\*+\s*$/g, '')
      .trim()
      .slice(0, 1000)
  }

  function headingPrompt(heading) {
    const title = cleanQuestionTitle(heading.textContent)
    if (!title || title.toLowerCase() === 'your answer') return ''
    const extra = []
    const described = heading.getAttribute?.('aria-describedby') || ''
    for (const id of described.split(/\s+/)) {
      if (!id) continue
      const node = document.getElementById(id)
      if (!node || heading.contains(node)) continue
      const t = cleanQuestionTitle(node.textContent)
      if (!t || /required question/i.test(t) || title.includes(t)) continue
      extra.push(t)
    }
    return (extra.length ? `${title} ${extra.join(' ')}` : title).slice(0, 1000)
  }

  /** Nearest heading before this field, when the prompt isn't a previous sibling. */
  function headingBesideField(el) {
    const root = document.body
    if (!root) return ''
    let chosen = null
    for (const q of root.querySelectorAll(QUESTION_HEADING_SEL)) {
      if (q.contains(el) || q.closest?.(`[${HOST_ATTR}]`)) continue
      if (q.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) chosen = q
    }
    if (!chosen) return ''
    const t = headingPrompt(chosen)
    if (!t || isEditorChromeText(t)) return ''
    return t
  }

  function isEditorChromeText(text) {
    const t = String(text || '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!t) return true
    if (/press alt\/opt\+f10|keyboard shortcuts/i.test(t)) return true
    if (/^rich text editor\.?$/i.test(t)) return true
    if (/^your answer$/i.test(t)) return true
    if (/^min:\s*\d+/i.test(t)) return true
    if (/\b\d+\s*\/\s*\d+\s*words?\b/i.test(t) && t.length < 48) return true
    if (/please complete this required question/i.test(t) && t.length < 90) return true
    if (/^(required|optional)\*?$/i.test(t)) return true
    if (/^(div|span|textarea|input|button|p)$/i.test(t)) return true
    if (/^(in progress|not started|complete|completed)$/i.test(t)) return true
    return false
  }

  function blockText(node) {
    if (!(node instanceof Element)) return ''
    if (node.closest?.(`[${HOST_ATTR}]`)) return ''
    const clone = node.cloneNode(true)
    clone
      .querySelectorAll?.(
        'input, textarea, select, button, script, style, svg, [contenteditable]',
      )
      .forEach((n) => n.remove())
    return cleanQuestionTitle(clone.textContent)
  }

  function ownsAnotherField(node, field) {
    if (!(node instanceof Element)) return false
    const hits = node.querySelectorAll?.(FIELD_SEL) || []
    for (const hit of hits) {
      if (hit !== field && !field.contains(hit) && isEligibleField(hit)) return true
    }
    return false
  }

  /** Nearest text above this box. The tag name is never the question. */
  function questionAboveField(el) {
    let node = el
    for (let depth = 0; depth < 12 && node && node !== document.body; depth++) {
      let sib = node.previousElementSibling
      for (let i = 0; i < 6 && sib; i++) {
        if (!ownsAnotherField(sib, el)) {
          const raw = (sib.textContent || '').replace(/\s+/g, ' ').trim()
          if (raw.length > 0 && raw.length <= 1500) {
            const t = blockText(sib)
            if (t && !isEditorChromeText(t) && t.length >= 2) return t
          }
        }
        sib = sib.previousElementSibling
      }
      node = node.parentElement
    }
    return ''
  }

  let aiTabName = ''
  let aiTabNamePath = ''
  let aiTabRequested = false
  let aiTabRequestedPath = ''
  let aiTabHadQuestions = false
  let aiTabInFlight = false
  let aiTabInFlightPath = ''

  function resetAiTabNameIfPathChanged() {
    const path = pagePathname()
    if (aiTabNamePath && aiTabNamePath !== path) {
      aiTabName = ''
      aiTabNamePath = ''
    }
    if (aiTabRequestedPath && aiTabRequestedPath !== path) {
      aiTabRequested = false
      aiTabHadQuestions = false
    }
  }

  function pageFormContext() {
    const root = document.querySelector('main, [role="main"]') || document.body
    let heading = ''
    for (const n of root.querySelectorAll('h1, [role="heading"]')) {
      if (
        n.closest?.(
          `nav, header, footer, aside, [role="navigation"], [role="banner"], [${HOST_ATTR}]`,
        )
      ) {
        continue
      }
      const level = n.getAttribute?.('aria-level')
      if (n.tagName !== 'H1' && level && level !== '1') continue
      heading = cleanQuestionTitle(n.textContent)
      break
    }
    const bits = []
    for (const n of root.querySelectorAll('h1, h2, h3, p, legend, [role="heading"]')) {
      if (n.closest?.(`nav, header, footer, aside, [${HOST_ATTR}]`)) continue
      const t = cleanQuestionTitle(n.textContent)
      if (!t || t.length < 3 || isEditorChromeText(t) || bits.includes(t)) continue
      bits.push(t)
      if (bits.join(' ').length > 1400) break
    }
    const questions = collectPageFields()
      .map((f) => f.label)
      .filter((label) => label && label !== 'Question')
      .slice(0, 12)
    return {
      documentTitle: String(document.title || '').slice(0, 200),
      heading: heading.slice(0, 200),
      intro: bits.join('\n').slice(0, 1600),
      questions,
      hostname: location.hostname || '',
      path: location.pathname || '/',
      fallback: heuristicPageFormName(),
    }
  }

  function requestAiTabName() {
    resetAiTabNameIfPathChanged()
    const path = pagePathname()
    if (aiTabName && aiTabNamePath === path) return
    if (aiTabInFlight && aiTabInFlightPath === path) return
    if (aiTabRequested && aiTabRequestedPath === path && aiTabHadQuestions) return
    if (!listEligibleInDocument().length) return
    aiTabRequested = true
    aiTabRequestedPath = path
    aiTabInFlight = true
    aiTabInFlightPath = path
    let context
    try {
      context = pageFormContext()
    } catch {
      aiTabRequested = false
      aiTabInFlight = false
      aiTabInFlightPath = ''
      return
    }
    aiTabHadQuestions = context.questions.length > 0
    const requestedPath = path
    try {
      chrome.runtime.sendMessage(
        {
          type: 'SUMMARIZE_FORM_TAB',
          context,
          hostname: location.hostname,
          pagePath: requestedPath,
        },
        (resp) => {
          void chrome.runtime.lastError
          if (aiTabInFlightPath === requestedPath) {
            aiTabInFlight = false
            aiTabInFlightPath = ''
          }
          if (pagePathname() !== requestedPath) return
          const title = typeof resp?.title === 'string' ? resp.title.trim() : ''
          if (title) {
            aiTabName = title.slice(0, 80)
            aiTabNamePath = requestedPath
          }
        },
      )
    } catch {
      aiTabInFlight = false
      aiTabInFlightPath = ''
    }
  }

  /** Page heading, then the document title. Same steps on every site. */
  function heuristicPageFormName() {
    const root = document.querySelector('main, [role="main"]') || document.body
    let h1 = null
    for (const n of root.querySelectorAll('h1, [role="heading"]')) {
      if (n.closest?.(`nav, header, footer, aside, [role="navigation"], [role="banner"], [${HOST_ATTR}]`)) {
        continue
      }
      const level = n.getAttribute?.('aria-level')
      if (n.tagName !== 'H1' && level && level !== '1') continue
      h1 = n
      break
    }
    const heading = h1 ? cleanQuestionTitle(h1.textContent) : ''
    if (typeof pickFormName === 'function') {
      return pickFormName({
        heading,
        documentTitle: document.title || '',
        hostname: location.hostname || '',
        path: location.pathname || '/',
      })
    }
    return heading || document.title || ''
  }

  function pageFormName() {
    resetAiTabNameIfPathChanged()
    requestAiTabName()
    if (aiTabName && aiTabNamePath === pagePathname()) return aiTabName
    return heuristicPageFormName()
  }

  function fieldLabelBase(el) {
    const above = questionAboveField(el)
    if (above) return above
    const fromHeading = headingBesideField(el)
    if (fromHeading && !isEditorChromeText(fromHeading)) return fromHeading

    /** @type {string[]} */
    const candidates = []
    const consider = (raw, maxLen = 60) => {
      const t = cleanFieldLabel(raw)
      if (!t || t.length < 2 || t.length > maxLen) return
      if (t.toLowerCase() === 'your answer') return
      if (isPromptLikeLabel(t)) return
      candidates.push(t)
    }

    const parentLabel = el.closest?.('label')
    if (parentLabel) {
      const clone = parentLabel.cloneNode(true)
      clone.querySelectorAll?.('input, textarea, select, button')?.forEach((n) => n.remove())
      consider(clone.textContent)
    }

    if (el.id) {
      try {
        const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
        if (lab) consider(lab.textContent)
      } catch {
        /* ignore */
      }
    }

    const labelledBy = attr(el, 'aria-labelledby')
    if (labelledBy) {
      for (const id of labelledBy.split(/\s+/)) {
        const lab = document.getElementById(id)
        if (lab) consider(lab.textContent)
      }
    }

    let sib = el.previousElementSibling
    for (let i = 0; i < 4 && sib; i++) {
      const tag = sib.tagName?.toLowerCase?.() || ''
      if (tag === 'label' || tag === 'span' || tag === 'p' || tag === 'div' || /^h[1-6]$/.test(tag)) {
        // Prefer short labels ("Long Answer", "Personal Statement")
        consider(sib.textContent, 60)
      }
      sib = sib.previousElementSibling
    }

    const aria = attr(el, 'aria-label')
    if (aria && !isEditorChromeText(aria)) consider(aria)

    let node = el.parentElement
    for (let depth = 0; depth < 4 && node; depth++) {
      const q = node.querySelector?.(
        '[role="heading"], .freebirdFormviewerComponentsQuestionBaseTitle, [class*="QuestionTitle"], [class*="FieldLabel"], [class*="field-label"]',
      )
      if (q && !q.contains(el)) consider(q.textContent)
      node = node.parentElement
    }

    // Prefer the shortest real label (field name), not a long instruction blob.
    if (candidates.length > 0) {
      candidates.sort((a, b) => a.length - b.length)
      return candidates[0]
    }

    const ph = attr(el, 'placeholder')
    if (ph && !isPromptLikeLabel(ph)) {
      const t = cleanFieldLabel(ph)
      if (t && t.length < 80) return t
    }

    return 'Question'
  }

  function fieldLabel(el) {
    const base = fieldLabelBase(el) || 'Field'
    const all = listEligibleInDocument()
    const same = all.filter((f) => fieldLabelBase(f) === base)
    if (same.length <= 1) return base
    const n = same.indexOf(el) + 1
    return `${base} (${n})`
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

  /**
   * Site search, command palettes, and header chrome. Grammarly skips these
   * even when the control is a plain text box.
   */
  function isSearchField(el) {
    if (!(el instanceof Element)) return false
    const role = attr(el, 'role').toLowerCase()
    if (role === 'searchbox' || role === 'search' || role === 'combobox') return true
    const autocomplete = attr(el, 'autocomplete').toLowerCase()
    if (autocomplete === 'search') return true
    const ariaAuto = attr(el, 'aria-autocomplete').toLowerCase()
    if (ariaAuto === 'list' || ariaAuto === 'both' || ariaAuto === 'inline') return true
    if (el instanceof HTMLInputElement && (el.type || '').toLowerCase() === 'search') return true

    const bits = [
      attr(el, 'name'),
      attr(el, 'id'),
      attr(el, 'placeholder'),
      attr(el, 'aria-label'),
      attr(el, 'aria-placeholder'),
      attr(el, 'title'),
    ].join(' ')
    if (/\b(search|find|query|lookup)\b/i.test(bits)) return true
    if (el.closest?.('[role="search"], [role="searchbox"]')) return true

    const form = el.closest?.('form')
    if (form instanceof HTMLFormElement) {
      const formBits = `${attr(form, 'role')} ${attr(form, 'id')} ${attr(form, 'name')} ${attr(form, 'action')} ${typeof form.className === 'string' ? form.className : ''}`
      if (/\bsearch\b/i.test(formBits)) return true
    }

    // A single-line input in the site header is a search box, not a document.
    if (
      el instanceof HTMLInputElement &&
      (el.type || 'text').toLowerCase() !== 'email' &&
      el.closest?.('header, nav, [role="banner"], [role="navigation"]')
    ) {
      return true
    }
    return false
  }

  function isExcludedInput(el, { formHost = false } = {}) {
    if (!(el instanceof HTMLInputElement)) return false
    const type = (el.type || 'text').toLowerCase()
    // On dedicated form pages, keep short text / tel / number / email so blanks
    // and addresses sync as ## sections. Elsewhere stay essay/email-only.
    const alwaysSkip = [
      'password',
      'search',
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
    ]
    const nonFormSkip = ['tel', 'number', 'url']
    if (alwaysSkip.includes(type)) return true
    if (!formHost && nonFormSkip.includes(type)) return true
    if (!formHost && PHONE_CUES.test(fieldMetaText(el))) return true
    return false
  }

  function isGoogleFormsHost() {
    try {
      if (/(^|\.)forms\.google\.com$/i.test(location.hostname)) return true
      return (
        /(^|\.)docs\.google\.com$/i.test(location.hostname) &&
        /\/forms\//i.test(location.pathname)
      )
    } catch {
      return false
    }
  }

  /** Achilles /fillout /apply-style pages where every visible input matters. */
  function isDedicatedFormHost() {
    try {
      const h = location.hostname || ''
      const p = location.pathname || ''
      if (isGoogleFormsHost()) return true
      if (/(^|\.)forms\./i.test(h)) return true
      if (/typeform|fillout|tally\.so|jotform|airtable|neopply/i.test(h)) return true
      if (/\/f\/|\/forms?\/|\/apply\b|\/viewform\b/i.test(p)) return true
      return false
    } catch {
      return false
    }
  }

  /** Google Forms answer widgets (short + paragraph) — always copilot targets. */
  function isGoogleFormsAnswerField(el) {
    if (!isGoogleFormsHost()) return false
    if (!(el instanceof HTMLElement)) return false
    if (el instanceof HTMLInputElement) {
      if (isExcludedInput(el, { formHost: true })) return false
      const type = (el.type || 'text').toLowerCase()
      return type === 'text' || type === '' || type === 'email'
    }
    if (el instanceof HTMLTextAreaElement) {
      return !el.disabled && !el.readOnly
    }
    // Forms sometimes wraps the control; aria-label is almost always "Your answer".
    const aria = attr(el, 'aria-label').toLowerCase()
    if (aria === 'your answer' || aria.includes('your answer')) return true
    return Boolean(
      el.closest?.(
        '[role="listitem"], .freebirdFormviewerViewItemsItemItem, [class*="QuestionItem"]',
      ) &&
        (el.isContentEditable || attr(el, 'role').toLowerCase() === 'textbox'),
    )
  }

  /** Multi-line / essay surfaces — not short name/phone/address inputs. */
  function isEssayLikeField(el) {
    if (el instanceof HTMLTextAreaElement) {
      if (el.disabled || el.readOnly) return false
      const rows = Number(el.rows) || 0
      const rect = el.getBoundingClientRect()
      if (rect.width < 80) return false
      // Google Forms sets rows="1" and sizes via CSS — don't require rows>=3.
      if (rows >= 2) return true
      if (rect.height >= 48) return true
      return false
    }

    if (el instanceof HTMLElement && el.isContentEditable) {
      if (el.closest('[contenteditable="false"]')) return false
      const parentEdit = el.parentElement?.closest?.(
        '[contenteditable="true"], [contenteditable=""]',
      )
      if (parentEdit && parentEdit !== el) return false
      const rect = el.getBoundingClientRect()
      return rect.width >= 160 && rect.height >= 72
    }

    if (el instanceof HTMLElement && attr(el, 'role').toLowerCase() === 'textbox') {
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return false
      const rect = el.getBoundingClientRect()
      return rect.width >= 160 && rect.height >= 72
    }

    return false
  }

  /**
   * Writable long-form surfaces + email. On dedicated form hosts, also short
   * text/tel/number inputs so blank fields become ## sections.
   */
  function isEligibleField(el) {
    if (!el || el.nodeType !== 1) return false
    if (isEditorDocumentPage()) return false
    if (el.closest?.(`#${BADGE_HOST_ID}, #${PANEL_HOST_ID}`)) return false
    if (el.hasAttribute?.(HOST_ATTR)) return false
    if (isSearchField(el)) return false

    if (isEmailComposeBody(el)) return true
    if (isGoogleFormsAnswerField(el)) return true

    const formHost = isDedicatedFormHost()
    if (el instanceof HTMLInputElement) {
      if (isExcludedInput(el, { formHost })) return false
      if (formHost) {
        const type = (el.type || 'text').toLowerCase()
        return (
          type === 'text' ||
          type === '' ||
          type === 'email' ||
          type === 'tel' ||
          type === 'number' ||
          type === 'url'
        )
      }
      // Non-form pages: single-line text inputs stay off (name/address noise).
      return isEmailField(el)
    }

    return isEssayLikeField(el)
  }

  /** Snapshot every eligible field on this page (including empty blanks). */
  function collectPageFields() {
    const all = listEligibleInDocument()
    return all.map((field, fieldIndex) => ({
      fieldKey: stableFieldKey(field),
      label: fieldLabel(field),
      plaintext: readFieldText(field),
      fieldIndex,
    }))
  }

  function isNeopplyPage() {
    try {
      if (/neopply/i.test(location.hostname)) return true
      if (/neopply/i.test(document.title || '')) return true
      if (document.querySelector('img[src*="Neopply"], img[alt*="Neopply" i], img[src*="Apply-Hub"]')) {
        return true
      }
      return false
    } catch {
      return false
    }
  }

  function readNeopplyAccessToken() {
    try {
      const raw = localStorage.getItem('sb-sebwzugagzamomcicutc-auth-token')
      if (!raw) return ''
      const parsed = JSON.parse(raw)
      const token = parsed?.access_token || parsed?.currentSession?.access_token || ''
      return typeof token === 'string' ? token : ''
    } catch {
      return ''
    }
  }

  function syncNeopplyAccount() {
    const accessToken = readNeopplyAccessToken()
    if (!accessToken) return
    try {
      chrome.runtime.sendMessage({ type: 'IMPORT_NEOPPLY', accessToken }, () => {
        void chrome.runtime.lastError
      })
    } catch {
      /* ignore */
    }
  }

  function fieldValueForProfile(el) {
    if (el instanceof HTMLSelectElement) {
      const opt = el.selectedOptions?.[0]
      return (opt?.textContent || el.value || '').trim()
    }
    return readFieldText(el).trim()
  }

  function shouldSkipProfileField(el) {
    if (!(el instanceof Element)) return true
    if (el.closest?.(`#${BADGE_HOST_ID}, #${PANEL_HOST_ID}`)) return true
    if (el.hasAttribute?.(HOST_ATTR)) return true
    if (isSearchField(el)) return true
    if (el instanceof HTMLInputElement) {
      const type = (el.type || 'text').toLowerCase()
      if (
        ['password', 'hidden', 'search', 'checkbox', 'radio', 'file', 'submit', 'button', 'reset', 'image', 'range', 'color'].includes(
          type,
        )
      ) {
        return true
      }
    }
    return false
  }

  function observationFromField(el, source) {
    if (shouldSkipProfileField(el)) return null
    const value = fieldValueForProfile(el)
    if (!value) return null
    const label =
      (isEligibleField(el) ? fieldLabel(el) : '') ||
      questionTitleNear(el) ||
      attr(el, 'aria-label') ||
      attr(el, 'name') ||
      attr(el, 'placeholder') ||
      attr(el, 'autocomplete')
    if (!label || /^your answer$/i.test(label)) return null
    return {
      label,
      value,
      kind: el instanceof HTMLSelectElement ? 'choice' : 'text',
      options:
        el instanceof HTMLSelectElement
          ? [...el.options].map((opt) => (opt.textContent || opt.value || '').trim()).filter(Boolean)
          : [],
      selected: el instanceof HTMLSelectElement ? [value] : [],
      hostname: location.hostname,
      source: source || (isNeopplyPage() ? 'neopply' : 'fill'),
      autocomplete: attr(el, 'autocomplete'),
      name: attr(el, 'name'),
      id: attr(el, 'id'),
      placeholder: attr(el, 'placeholder'),
      inputType: el instanceof HTMLInputElement ? el.type || '' : '',
      fieldKey: isEligibleField(el) ? stableFieldKey(el) : '',
    }
  }

  function questionTitleNear(el) {
    const above = questionAboveField(el)
    if (above) return above.slice(0, 1000)
    const group = el.closest?.(
      '[role="listitem"], [role="radiogroup"], [role="group"], fieldset, [class*="Question"]',
    )
    const heading = group?.querySelector?.(
      '[role="heading"], legend, [class*="QuestionTitle"], [class*="question"]',
    )
    const text = (heading?.textContent || '').replace(/\s+/g, ' ').trim()
    return text.slice(0, 220)
  }

  function optionLabel(el) {
    const aria = attr(el, 'aria-label')
    if (aria && !/^your answer$/i.test(aria)) return aria
    const parentLabel = el.closest?.('label')
    if (parentLabel) {
      const clone = parentLabel.cloneNode(true)
      clone.querySelectorAll?.('input, textarea, select, button')?.forEach((n) => n.remove())
      const text = (clone.textContent || '').replace(/\s+/g, ' ').trim()
      if (text) return text.slice(0, 120)
    }
    if (el.id) {
      try {
        const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
        const text = (lab?.textContent || '').replace(/\s+/g, ' ').trim()
        if (text) return text.slice(0, 120)
      } catch {
        /* ignore */
      }
    }
    const nearby = (el.parentElement?.textContent || '').replace(/\s+/g, ' ').trim()
    return nearby.slice(0, 120)
  }

  function isChoiceSelected(el) {
    if (el instanceof HTMLInputElement) return el.checked
    return attr(el, 'aria-checked') === 'true'
  }

  function choiceControls() {
    return [
      ...document.querySelectorAll(
        'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"]',
      ),
    ].filter((el) => {
      if (!(el instanceof Element)) return false
      if (el.closest?.(`#${BADGE_HOST_ID}, #${PANEL_HOST_ID}`)) return false
      if (el instanceof HTMLInputElement && el.disabled) return false
      return true
    })
  }

  function choiceGroups() {
    const groups = new Map()
    for (const el of choiceControls()) {
      const root =
        el.closest?.(
          '[role="listitem"], [role="radiogroup"], [role="group"], fieldset, [class*="Question"]',
        ) || el.parentElement
      if (!root) continue
      const list = groups.get(root) || []
      list.push(el)
      groups.set(root, list)
    }
    return [...groups.entries()].map(([root, controls]) => {
      const question =
        questionTitleNear(controls[0]) ||
        attr(root, 'aria-label') ||
        (root.querySelector?.('[role="heading"], legend')?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim()
      const options = controls.map((el) => ({
        el,
        label: optionLabel(el),
        selected: isChoiceSelected(el),
      }))
      const selected = options.filter((opt) => opt.selected && opt.label).map((opt) => opt.label)
      const kind = controls.some(
        (el) =>
          (el instanceof HTMLInputElement && el.type === 'radio') || attr(el, 'role') === 'radio',
      )
        ? 'choice'
        : 'checkbox'
      return { question: question.slice(0, 220), kind, options, selected }
    })
  }

  function harvestChoiceSnapshots() {
    return choiceGroups()
      .filter((group) => group.question && group.selected.length > 0)
      .map((group) => {
        const otherInput = otherInputNear(group.options[0]?.el)
        const otherText = otherInput ? readFieldText(otherInput).trim() : ''
        const otherSelected = group.options.some(
          (opt) => opt.selected && /^other\b/i.test(normalizeChoice(opt.label)),
        )
        const selected = group.selected.map((label) => {
          if (otherSelected && otherText && /^other\b/i.test(normalizeChoice(label))) return otherText
          return label
        })
        return {
          label: group.question,
          question: group.question,
          value: selected.join(', '),
          kind: group.kind,
          options: group.options.map((opt) => opt.label).filter(Boolean),
          selected,
          hostname: location.hostname,
          source: isNeopplyPage() ? 'neopply' : 'fill',
        }
      })
  }

  function normalizeChoice(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^\w\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  function questionsLookClose(left, right) {
    const a = normalizeChoice(left)
    const b = normalizeChoice(right)
    if (!a || !b) return false
    if (a === b) return true
    const aw = new Set(a.split(' ').filter((w) => w.length > 2))
    const bw = b.split(' ').filter((w) => w.length > 2)
    if (aw.size === 0 || bw.length === 0) return false
    const shared = bw.filter((w) => aw.has(w)).length
    return shared >= Math.min(aw.size, bw.length) && shared >= 2
  }

  function selectChoice(el) {
    if (isChoiceSelected(el)) return
    if (el instanceof HTMLElement) el.click()
  }

  function applyKnownChoices(profile) {
    const answers = Array.isArray(profile?.answers) ? profile.answers : []
    const stored = answers.filter(
      (row) => row && (row.kind === 'checkbox' || row.kind === 'choice') && Array.isArray(row.selected),
    )
    if (stored.length === 0) return
    for (const group of choiceGroups()) {
      if (!group.question) continue
      // Leave a group alone once the person has already chosen something.
      if (group.selected.length > 0) continue
      const match = stored.find((row) => questionsLookClose(group.question, row.label || row.question))
      if (!match) continue
      const known = new Set((match.selected || []).map(normalizeChoice).filter(Boolean))
      for (const option of group.options) {
        const key = normalizeChoice(option.label)
        if (!key || !known.has(key)) continue
        selectChoice(option.el)
      }
    }
  }

  function harvestNeopplyStorage() {
    if (!isNeopplyPage()) return []
    const out = []
    const push = (label, value, slot) => {
      const text = String(value || '').trim()
      if (!text) return
      out.push({
        label,
        value: text,
        slot,
        hostname: location.hostname,
        source: 'neopply',
      })
    }
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i) || ''
        if (!/^app:.+:answers$/.test(key)) continue
        let parsed = null
        try {
          parsed = JSON.parse(localStorage.getItem(key) || '')
        } catch {
          parsed = null
        }
        const profile = parsed?.profile || parsed?.answers?.profile
        if (!profile || typeof profile !== 'object') continue
        const full =
          profile.full_name ||
          [profile.given_name, profile.family_name].filter(Boolean).join(' ')
        push('Full name', full, 'full_name')
        push('First name', profile.given_name, 'given_name')
        push('Last name', profile.family_name, 'family_name')
        push('Email', profile.email, 'email')
        push('Phone', profile.phone_number, 'phone')
        push('Date of birth', profile.date_of_birth, 'date_of_birth')
        push('Sex', profile.sex, 'sex')
        push('Street', profile.address_line1, 'address_line1')
        push('Address line 2', profile.address_line2, 'address_line2')
        push('City', profile.address_city, 'address_city')
        push('State', profile.address_state, 'address_state')
        push('ZIP', profile.address_postal_code, 'address_postal_code')
        push('Country', profile.address_country, 'address_country')
        push('Personal statement', profile.personal_statement, 'personal_statement')
        push(
          'Parent / guardian',
          profile.parent_guardian_name ||
            [profile.parent_guardian_first_name, profile.parent_guardian_last_name]
              .filter(Boolean)
              .join(' '),
          'parent_guardian_name',
        )
        push('Parent email', profile.parent_guardian_email, 'parent_guardian_email')
        push('Parent phone', profile.parent_guardian_phone, 'parent_guardian_phone')
        push(
          'Emergency contact',
          profile.emergency_contact_name ||
            [profile.emergency_contact_first_name, profile.emergency_contact_last_name]
              .filter(Boolean)
              .join(' '),
          'emergency_contact_name',
        )
        push('Emergency phone', profile.emergency_contact_phone, 'emergency_contact_phone')
      }
    } catch {
      /* ignore */
    }
    return out
  }

  let profileHarvestTimer = null
  function harvestApplicantProfile() {
    try {
      chrome.runtime.sendMessage({ type: 'GET_ANSWER_TRACKING' }, (state) => {
        if (chrome.runtime.lastError || state?.trackingEnabled === false) return
        const fields = []
        const nodes = document.querySelectorAll('input, textarea, select')
        for (const el of nodes) {
          const obs = observationFromField(el)
          if (!obs) continue
          if (userEditedFields.has(el)) obs.corrected = true
          fields.push(obs)
        }
        fields.push(...harvestChoiceSnapshots(), ...harvestNeopplyStorage())
        if (fields.length === 0) return
        chrome.runtime.sendMessage(
          { type: 'REMEMBER_APPLICANT_FIELDS', fields: fields.slice(0, 120) },
          () => {
            void chrome.runtime.lastError
          },
        )
      })
    } catch {
      /* ignore */
    }
  }

  function isOtherChoiceInput(el) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false
    if (el instanceof HTMLInputElement) {
      const type = (el.type || 'text').toLowerCase()
      if (!['text', '', 'search'].includes(type)) return false
    }
    let node = el.parentElement
    for (let depth = 0; depth < 5 && node; depth++) {
      const controls = node.querySelectorAll(
        'input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]',
      )
      if (controls.length > 1) return false
      const labelText = (node.textContent || '').replace(/\s+/g, ' ').trim()
      if (/^other\b/i.test(labelText) && controls.length <= 1) return true
      node = node.parentElement
    }
    return false
  }

  function choiceResemblesOption(answer, option) {
    const norm = (text) =>
      String(text || '')
        .toLowerCase()
        .replace(/[^\w\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    const a = norm(answer)
    const b = norm(option)
    if (!a || !b || /^other\b/.test(b)) return false
    if (a === b) return true
    const shorter = a.length <= b.length ? a : b
    const longer = a.length <= b.length ? b : a
    return shorter.length >= 4 && longer.startsWith(shorter)
  }

  function otherInputNear(el) {
    const root =
      el?.closest?.('[role="listitem"], [role="radiogroup"], [role="group"], fieldset') ||
      el?.parentElement
    if (!root) return null
    return [...root.querySelectorAll('input, textarea')].find((input) => isOtherChoiceInput(input)) || null
  }

  function clearOtherIfOptionMatches(group) {
    const input = otherInputNear(group.options[0]?.el)
    if (!input) return
    const current = readFieldText(input).trim()
    if (!current) return
    const hit = group.options.find(
      (opt) => !/^other\b/i.test(normalizeChoice(opt.label)) && choiceResemblesOption(current, opt.label),
    )
    if (!hit) return
    writeFieldText(input, '', false)
    if (!isChoiceSelected(hit.el)) {
      selectChoice(hit.el)
      autofilledChoices.set(hit.el, normalizeChoice(hit.label))
    }
  }

  function collectAutofillRequest() {
    const textFields = []
    const textEls = []
    for (const el of listEligibleInDocument()) {
      const current = readFieldText(el).trim()
      if (current) continue
      textEls.push(el)
      textFields.push({
        label: fieldLabel(el),
        autocomplete: attr(el, 'autocomplete'),
        name: attr(el, 'name'),
        inputType: el instanceof HTMLInputElement ? el.type || '' : '',
        current: '',
        otherChoice: isOtherChoiceInput(el),
      })
    }
    const groups = choiceGroups().filter((group) => group.selected.length === 0)
    return {
      textEls,
      textFields,
      groups,
      choices: groups.map((group) => ({
        question: group.question,
        kind: group.kind,
        options: group.options.map((opt) => opt.label),
        selected: [],
      })),
    }
  }

  function autofillWithPadder() {
    if (window !== window.top) return Promise.resolve({ ok: false, skipped: true, filled: 0 })
    const request = collectAutofillRequest()
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'PLAN_FORM_AUTOFILL',
            texts: request.textFields,
            choices: request.choices,
          },
          (plan) => {
            if (chrome.runtime.lastError || !plan?.ok) {
              resolve({ ok: false, filled: 0 })
              return
            }
            let filled = 0
            for (const item of plan.texts || []) {
              const el = request.textEls[item.index]
              if (!el || typeof item.value !== 'string' || !item.value.trim()) continue
              if (readFieldText(el).trim()) continue
              writeFieldText(el, item.value, isEmailField(el))
              autofilledFields.set(el, item.value.trim())
              filled += 1
            }
            const wanted = new Set(
              (plan.choices || []).flatMap((group) =>
                (group.options || []).map((label) => normalizeChoice(label)),
              ),
            )
            for (const item of plan.choices || []) {
              const group = request.groups[item.index]
              if (!group) continue
              const picks = new Set((item.options || []).map(normalizeChoice))
              for (const option of group.options) {
                const key = normalizeChoice(option.label)
                if (!key || !picks.has(key) || !wanted.has(key)) continue
                if (isChoiceSelected(option.el)) continue
                selectChoice(option.el)
                autofilledChoices.set(option.el, key)
                filled += 1
              }
              const otherText = typeof item.otherText === 'string' ? item.otherText.trim() : ''
              const otherInput = otherInputNear(group.options[0]?.el)
              if (otherText && otherInput && !readFieldText(otherInput).trim()) {
                const resembles = group.options.some(
                  (opt) =>
                    !/^other\b/i.test(normalizeChoice(opt.label)) &&
                    choiceResemblesOption(otherText, opt.label),
                )
                if (!resembles) {
                  writeFieldText(otherInput, otherText, false)
                  autofilledFields.set(otherInput, otherText)
                  filled += 1
                }
              }
            }
            for (const group of choiceGroups()) clearOtherIfOptionMatches(group)
            refreshClearAutofillButton()
            resolve({ ok: true, filled, clearable: autofilledFields.size + autofilledChoices.size })
          },
        )
      } catch {
        resolve({ ok: false, filled: 0 })
      }
    })
  }

  function refreshClearAutofillButton() {
    if (!clearAutofillButton) return
    clearAutofillButton.hidden = autofilledFields.size === 0
  }

  function emptyTextControl(el) {
    if (!(el instanceof HTMLElement)) return
    el.focus()
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const proto =
        el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
      if (setter) setter.call(el, '')
      else el.value = ''
      el.dispatchEvent(
        new InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'deleteContentBackward',
          data: null,
        }),
      )
      el.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward', data: null }),
      )
      el.dispatchEvent(new Event('change', { bubbles: true }))
      el.blur()
      return
    }
    if (el.isContentEditable || attr(el, 'role').toLowerCase() === 'textbox') {
      const selection = window.getSelection()
      if (selection) {
        const range = document.createRange()
        range.selectNodeContents(el)
        selection.removeAllRanges()
        selection.addRange(range)
        try {
          document.execCommand('delete')
        } catch {
          /* ignore */
        }
      }
      if ((el.textContent || '').replace(/\u00a0/g, ' ').trim()) {
        el.textContent = ''
        el.dispatchEvent(
          new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward', data: null }),
        )
      }
      el.dispatchEvent(new Event('change', { bubbles: true }))
      el.blur()
    }
  }

  function clearPadderAutofill() {
    if (window !== window.top) return { ok: false, cleared: 0 }
    clearingAutofill = true
    let cleared = 0
    try {
      for (const [el, value] of [...autofilledFields.entries()]) {
        if (!(el instanceof Element) || !el.isConnected) {
          autofilledFields.delete(el)
          continue
        }
        if (readFieldText(el).trim() !== String(value || '').trim()) {
          autofilledFields.delete(el)
          continue
        }
        emptyTextControl(el)
        userEditedFields.add(el)
        autofilledFields.delete(el)
        cleared += 1
      }
    } finally {
      clearingAutofill = false
    }
    refreshClearAutofillButton()
    return { ok: true, cleared }
  }

  function ensureAutofillButton() {
    if (window !== window.top || isEditorDocumentPage()) return
    const hasForm = isDedicatedFormHost() || choiceGroups().length > 0
    if (!hasForm) return
    let host = document.getElementById(AUTOFILL_HOST_ID)
    if (!host) {
      host = document.createElement('div')
      host.id = AUTOFILL_HOST_ID
      host.setAttribute(HOST_ATTR, '1')
      host.style.cssText =
        'position:fixed;z-index:2147483646;right:20px;bottom:20px;pointer-events:auto;'
      const shadow = host.attachShadow({ mode: 'closed' })
      const style = document.createElement('style')
      style.textContent = `
        .stack { display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
        button {
          border: 0;
          border-radius: 999px;
          background: #0b1020;
          color: #fff;
          font: 600 13px/1 "Avenir Next", "Segoe UI", system-ui, sans-serif;
          padding: 10px 14px;
          cursor: pointer;
          box-shadow: 0 8px 22px rgba(11, 16, 32, 0.28);
        }
        button.quiet {
          background: #fff;
          color: #0b1020;
          border: 1px solid #e3e5ea;
          box-shadow: 0 6px 16px rgba(11, 16, 32, 0.12);
        }
        button:hover { filter: brightness(1.08); }
        button:disabled { opacity: 0.6; cursor: default; }
      `
      const stack = document.createElement('div')
      stack.className = 'stack'
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = 'Autofill with Padder'
      button.addEventListener('click', () => {
        button.disabled = true
        const label = button.textContent
        void autofillWithPadder().then((result) => {
          button.textContent =
            result?.filled > 0
              ? `Filled ${result.filled}`
              : 'Nothing saved for these questions'
          window.setTimeout(() => {
            button.textContent = label
            button.disabled = false
          }, 1800)
        })
      })
      const clearButton = document.createElement('button')
      clearButton.type = 'button'
      clearButton.className = 'quiet'
      clearButton.textContent = 'Clear Padder autofill'
      clearButton.hidden = true
      clearButton.addEventListener('click', () => {
        clearButton.disabled = true
        void Promise.resolve(clearPadderAutofill()).then((result) => {
          clearButton.disabled = false
          clearButton.textContent =
            result?.cleared > 0
              ? `Cleared ${result.cleared} text field${result.cleared === 1 ? '' : 's'}`
              : 'Nothing to clear'
          window.setTimeout(() => {
            clearButton.textContent = 'Clear Padder autofill'
          }, 1600)
        })
      })
      clearAutofillButton = clearButton
      stack.append(button, clearButton)
      shadow.append(style, stack)
      refreshClearAutofillButton()
      ;(document.documentElement || document.body).appendChild(host)
    }
  }

  function scheduleProfileHarvest() {
    if (profileHarvestTimer) clearTimeout(profileHarvestTimer)
    profileHarvestTimer = setTimeout(harvestApplicantProfile, 600)
  }

  function resolveFieldFromEventTarget(t) {
    if (!(t instanceof Element)) return null
    if (isEligibleField(t)) return t
    // Ancestors (click landed on inner node of a textbox host)
    const up =
      t.closest?.(FIELD_SEL) || null
    if (up && isEligibleField(up)) return up
    // Descendants (Google Forms often focuses/clicks a wrapper around textarea)
    const down = t.querySelector?.(FIELD_SEL) || null
    if (down && isEligibleField(down)) return down
    const near = t.closest?.('[role="listitem"], [class*="Question"], [class*="form-field"]')
    const inQuestion = near?.querySelector?.(FIELD_SEL) || null
    if (inQuestion && isEligibleField(inQuestion)) return inQuestion
    return null
  }

  function readEditableBlocks(el) {
    const blocks = [...el.children].filter((child) =>
      /^(P|DIV|LI|H[1-6])$/i.test(child.tagName),
    )
    if (blocks.length > 1) {
      return blocks
        .map((block) => readEditableBlocks(block).replace(/\n+$/g, ''))
        .join('\n')
    }
    if (blocks.length === 1 && blocks[0].querySelector('p, div, li')) {
      return readEditableBlocks(blocks[0])
    }
    return (el.innerText || el.textContent || '').replace(/\u00a0/g, ' ').replace(/\n$/, '')
  }

  function readFieldText(el) {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      return el.value || ''
    }
    if (el instanceof HTMLElement) {
      return readEditableBlocks(el)
    }
    return ''
  }

  /** Common App (and other CKEditor 5 hosts). The editable is not the saved value. */
  function isCkEditorField(el) {
    if (!(el instanceof Element)) return false
    if (el.closest?.('ca-ckeditor, .ck-editor')) return true
    return el.classList?.contains('ck-editor__editable') === true
  }

  function plainToParagraphHtml(value) {
    const lines = String(value).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
    return lines
      .map((line) => {
        const escaped = line
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
        return `<p>${escaped || '<br>'}</p>`
      })
      .join('')
  }

  /**
   * CKEditor 5 ignores innerHTML. setData lives on the page-world instance,
   * which this isolated script cannot see, so the page script does the write.
   * Returns true when that write landed.
   */
  function writeCkEditor(el, value) {
    // An empty paragraph still counts as "no answer" on Common App. Clear the model.
    const html = String(value).length ? plainToParagraphHtml(value) : ''
    el.setAttribute('data-padder-html', html)
    el.removeAttribute('data-padder-wrote')
    el.dispatchEvent(
      new CustomEvent('padder-write-host-field', { bubbles: true, composed: true }),
    )
    const wrote = el.getAttribute('data-padder-wrote')
    el.removeAttribute('data-padder-html')
    el.removeAttribute('data-padder-wrote')
    if (wrote !== '1') {
      console.warn('[padder] CKEditor did not take the answer — reload this tab')
    }
    return wrote === '1'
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
        new InputEvent('input', {
          bubbles: true,
          inputType: value ? 'insertText' : 'deleteContentBackward',
          data: value || null,
        }),
      )
      el.dispatchEvent(new Event('change', { bubbles: true }))
      if (!value && document.activeElement === el) el.blur()
      return
    }
    if (!(el instanceof HTMLElement)) return
    // Setting innerHTML here wipes CKEditor's view and still leaves the
    // Angular answer empty, so the word count stays 0.
    if (isCkEditorField(el)) return writeCkEditor(el, value)
    if (!isEmail) {
      el.style.lineHeight = '1.5'
      el.style.whiteSpace = 'pre-wrap'
    }
    const html = plainToParagraphHtml(value).replace(
      /<p>/g,
      '<p style="margin:0;line-height:1.5">',
    )
    el.innerHTML = html || '<p><br></p>'
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }),
    )
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }

  function ensureBadgeHost() {
    let host = document.getElementById(BADGE_HOST_ID)
    if (!host) {
      host = document.createElement('div')
      host.id = BADGE_HOST_ID
      host.setAttribute(HOST_ATTR, '1')
      host.style.cssText =
        'position:fixed;z-index:2147483645;pointer-events:none;top:0;left:0;width:0;height:0;overflow:visible;'
      ;(document.documentElement || document.body).appendChild(host)
    }
    if (host.dataset.padderSweep !== '1') {
      host.dataset.padderSweep = '1'
      // Drop badges this script did not create (the old Jocument "J" mark).
      const sweep = new MutationObserver(() => {
        for (const child of [...host.children]) {
          if (!allBadges.has(child)) child.remove()
        }
      })
      sweep.observe(host, { childList: true })
      for (const child of [...host.children]) {
        if (!allBadges.has(child)) child.remove()
      }
    }
    return host
  }

  function createBadgeButton(field) {
    const host = ensureBadgeHost()
    const wrap = document.createElement('div')
    wrap.setAttribute(HOST_ATTR, '1')
    wrap.style.cssText =
      'position:fixed;pointer-events:auto;width:26px;height:26px;z-index:2147483645;overflow:visible;'

    const shadow = wrap.attachShadow({ mode: 'closed' })
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.title = 'Expand in Padder (saves across reload)'
    btn.setAttribute('aria-label', 'Open Padder form editor')
    const face = document.createElement('span')
    face.className = 'face'
    const icon = document.createElement('img')
    icon.alt = ''
    // 128px source so the badge stays sharp on retina. icon32.png was the blur.
    icon.src = chrome.runtime.getURL('icons/icon128.png')
    const video = document.createElement('video')
    video.muted = true
    video.defaultMuted = true
    video.playsInline = true
    video.preload = 'auto'
    video.setAttribute('aria-hidden', 'true')
    video.src = chrome.runtime.getURL('icons/padder-hello.mp4')
    const canvas = document.createElement('canvas')
    // Logo sits in the middle ~56% of the square. Scale 0.39 matches the 26px
    // resting badge. Peak stays at the wave size that already looks right.
    const PLAY = 120
    const PX = 360
    canvas.width = PX
    canvas.height = PX
    canvas.className = 'hello'
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    face.appendChild(canvas)
    face.appendChild(icon)
    btn.appendChild(face)
    const style = document.createElement('style')
    style.textContent = `
      button {
        width: 26px; height: 26px; padding: 0; border: 0;
        background: transparent; cursor: pointer;
        display: grid; place-items: center;
      }
      button:hover { transform: translateY(-1px); }
      .face {
        position: relative; width: 26px; height: 26px; display: block;
      }
      img {
        width: 26px; height: 26px; display: block; position: relative; z-index: 1;
        filter: drop-shadow(0 4px 8px rgba(11,16,32,0.22));
      }
      video { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
      canvas.hello {
        position: absolute; left: 50%; top: 50%;
        width: ${PLAY}px; height: ${PLAY}px;
        transform: translate(-50%, -50%) scale(0.39);
        transform-origin: center;
        opacity: 0; pointer-events: none; z-index: 2;
        filter: drop-shadow(0 8px 14px rgba(11,16,32,0.18));
      }
      .face.hello img { opacity: 0; }
      .face.hello canvas.hello { opacity: 1; }
    `
    shadow.appendChild(style)
    shadow.appendChild(btn)
    shadow.appendChild(video)
    let raf = 0
    const seen = new Uint8Array(PX * PX)
    const stack = new Int32Array(PX * PX)
    const drawHello = () => {
      if (!ctx || video.readyState < 2) {
        if (!video.paused && !video.ended) raf = requestAnimationFrame(drawHello)
        return
      }
      ctx.drawImage(video, 0, 0, PX, PX)
      const frame = ctx.getImageData(0, 0, PX, PX)
      const d = frame.data
      const w = PX
      const h = PX
      // Knock out only the white backdrop. The face and belly are white too,
      // but the navy outline encloses them, so a flood fill from the edges
      // leaves that interior white alone.
      seen.fill(0)
      let top = 0
      const push = (i) => {
        if (seen[i]) return
        seen[i] = 1
        stack[top++] = i
      }
      for (let x = 0; x < w; x++) {
        push(x)
        push((h - 1) * w + x)
      }
      for (let y = 1; y < h - 1; y++) {
        push(y * w)
        push(y * w + w - 1)
      }
      while (top) {
        const i = stack[--top]
        const o = i * 4
        const min = d[o] < d[o + 1] ? d[o] : d[o + 1]
        const m = min < d[o + 2] ? min : d[o + 2]
        if (m < 228) continue
        d[o + 3] = 0
        const x = i % w
        if (x > 0) push(i - 1)
        if (x < w - 1) push(i + 1)
        if (i >= w) push(i - w)
        if (i < (h - 1) * w) push(i + w)
      }
      ctx.putImageData(frame, 0, 0)
      const t = video.currentTime || 0
      const dur = video.duration || 6
      const intro = 0.4
      const outro = 0.55
      // 0.39 matches the 26px resting badge. Peak is the wave size already in use.
      const rest = 0.39
      const peak = 0.64
      let s = peak
      if (t < intro) s = rest + (peak - rest) * (t / intro)
      else if (t > dur - outro) {
        const p = Math.min(1, (t - (dur - outro)) / outro)
        s = peak - (peak - rest) * p
      }
      canvas.style.transform = `translate(-50%, -50%) scale(${s})`
      if (!video.ended && !video.paused) raf = requestAnimationFrame(drawHello)
      else face.classList.remove('hello')
    }
    wrap.playHello = () => {
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
      cancelAnimationFrame(raf)
      face.classList.remove('hello')
      const begin = () => {
        const played = video.play()
        if (!played) return
        played
          .then(() => {
            face.classList.add('hello')
            raf = requestAnimationFrame(drawHello)
          })
          .catch(() => {
            face.classList.remove('hello')
          })
      }
      if (video.currentTime > 0.05) {
        video.addEventListener('seeked', begin, { once: true })
        try {
          video.currentTime = 0
        } catch {
          begin()
        }
      } else begin()
    }
    wrap.stopHello = () => {
      cancelAnimationFrame(raf)
      face.classList.remove('hello')
      video.pause()
    }
    const openFromBadge = (e) => {
      e.preventDefault()
      e.stopPropagation()
      try {
        openPanel(field)
      } catch (err) {
        console.error('[jocument-form-copilot] openPanel failed', err)
      }
    }
    // pointerdown: more reliable than click on Google Forms (site may swallow click).
    btn.addEventListener('pointerdown', openFromBadge)
    btn.addEventListener('mousedown', openFromBadge)
    btn.addEventListener('click', openFromBadge)
    badgeByField.set(field, wrap)
    allBadges.add(wrap)
    host.appendChild(wrap)
    return wrap
  }

  function positionBadge(field, badge) {
    const rect = field.getBoundingClientRect()
    if (rect.width < 8 || rect.height < 8) {
      badge.stopHello?.()
      badge.style.display = 'none'
      return
    }
    badge.style.display = 'block'
    const size = 26
    badge.style.top = `${Math.min(window.innerHeight - size - 8, Math.max(4, rect.bottom - size - 2))}px`
    badge.style.left = `${Math.min(window.innerWidth - size - 8, Math.max(4, rect.right - size))}px`
  }

  function hideOtherBadges(keepField) {
    for (const badge of allBadges) {
      const keep = keepField && badgeByField.get(keepField) === badge
      if (!keep) {
        badge.stopHello?.()
        badge.style.display = 'none'
      }
    }
  }

  function hideActiveBadge() {
    if (panelTarget) return
    if (activeField) {
      const badge = badgeByField.get(activeField)
      if (badge) {
        badge.stopHello?.()
        badge.style.display = 'none'
      }
    }
    activeField = null
  }

  function isOurUi(node) {
    return node instanceof Element && Boolean(node.closest?.(`[${HOST_ATTR}]`))
  }

  function showBadgeFor(field) {
    if (!isEligibleField(field)) return false
    let badge = badgeByField.get(field)
    const created = !badge
    if (!badge) badge = createBadgeButton(field)
    const wasHidden = badge.style.display === 'none'
    const switched = activeField !== field
    activeField = field
    hideOtherBadges(field)
    positionBadge(field, badge)
    // Wave on the first look, then at most once a minute. Other clicks just show the mark.
    const now = Date.now()
    if ((created || wasHidden || switched) && now - lastHelloAt >= HELLO_GAP_MS) {
      lastHelloAt = now
      badge.playHello?.()
    }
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

  function editorPageUrl() {
    try {
      return chrome.runtime.getURL('form-editor.html')
    } catch (err) {
      console.error(
        '[jocument-form-copilot] extension context invalidated — reload the extension and refresh this tab',
        err,
      )
      throw err
    }
  }

  function clearFrameReadyWatchdog() {
    if (frameReadyWatchdog) {
      clearTimeout(frameReadyWatchdog)
      frameReadyWatchdog = null
    }
  }

  function armFrameReadyWatchdog() {
    clearFrameReadyWatchdog()
    frameReadyWatchdog = setTimeout(() => {
      if (frameReady || !panelTarget) return
      if (frameRecreateAttempts >= 2) {
        console.error(
          '[jocument-form-copilot] form editor failed to load — reload the extension and refresh this tab',
        )
        return
      }
      frameRecreateAttempts += 1
      console.warn(
        '[jocument-form-copilot] form editor not ready — recreating iframe',
        frameRecreateAttempts,
      )
      const host = document.getElementById(PANEL_HOST_ID)
      if (host) mountEditorFrame(host, { force: true })
    }, 2800)
  }

  /** Mount (or remount) the form-editor iframe — recovers from blank/crashed pages. */
  function mountEditorFrame(host, { force = false } = {}) {
    const existing = host.querySelector('#jocument-form-editor-frame')
    if (existing && !force && frameReady) return existing

    if (existing) existing.remove()
    frameReady = false

    const frame = document.createElement('iframe')
    frame.id = 'jocument-form-editor-frame'
    frame.title = 'Padder form editor'
    frame.allow = 'clipboard-write'
    frame.style.cssText =
      'flex:1;width:100%;border:0;background:#f6f7f9;min-height:0;'
    // Cache-bust so a reloaded extension doesn't keep a dead document.
    frame.src = `${editorPageUrl()}?v=${Date.now()}`
    frame.addEventListener('load', () => {
      let href = ''
      try {
        href = frame.contentWindow?.location?.href || ''
      } catch {
        href = ''
      }
      if (href.startsWith('chrome-error://')) {
        if (frameRecreateAttempts < 2) {
          frameRecreateAttempts += 1
          mountEditorFrame(host, { force: true })
        }
        return
      }
      postInitToFrame()
      armFrameReadyWatchdog()
    })

    const handle = host.querySelector('[data-jocument-resize]')
    if (handle) host.insertBefore(frame, handle)
    else host.appendChild(frame)
    return frame
  }

  function ensurePanel() {
    let host = document.getElementById(PANEL_HOST_ID)
    if (host) return host

    host = document.createElement('div')
    host.id = PANEL_HOST_ID
    host.setAttribute(HOST_ATTR, '1')
    host.style.cssText =
      'position:fixed;z-index:2147483646;display:none;flex-direction:column;' +
      'background:#fff;border:1px solid #e6e7eb;border-radius:16px;' +
      'box-shadow:0 16px 40px rgba(11,16,32,0.14);overflow:hidden;min-width:200px;min-height:120px;'

    const handle = document.createElement('div')
    handle.setAttribute(HOST_ATTR, '1')
    handle.setAttribute('data-jocument-resize', '1')
    handle.title = 'Drag to resize'
    handle.style.cssText =
      'position:absolute;right:0;bottom:0;width:18px;height:18px;cursor:nwse-resize;' +
      'background:linear-gradient(135deg,transparent 50%,#c5c8d4 50%,#c5c8d4 60%,transparent 60%,' +
      'transparent 70%,#c5c8d4 70%,#c5c8d4 80%,transparent 80%);z-index:2;'

    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const rect = host.getBoundingClientRect()
      const sideExtra =
        (agentSidebarOpen ? agentSidebarWidth : 0) +
        (commentsSidebarOpen ? commentsSidebarWidth : 0)
      resizeState = {
        startX: e.clientX,
        startY: e.clientY,
        startW: Math.max(200, rect.width - sideExtra),
        startH: rect.height,
      }
      handle.setPointerCapture?.(e.pointerId)
    })

    host.appendChild(handle)
    ;(document.documentElement || document.body).appendChild(host)
    mountEditorFrame(host, { force: true })

    window.addEventListener('pointermove', (e) => {
      if (!resizeState || !panelTarget) return
      const dw = e.clientX - resizeState.startX
      const dh = e.clientY - resizeState.startY
      const sideExtra =
        (agentSidebarOpen ? agentSidebarWidth : 0) +
        (commentsSidebarOpen ? commentsSidebarWidth : 0)
      const maxW = window.innerWidth - 16 - sideExtra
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
    const commentsExtra = commentsSidebarOpen ? commentsSidebarWidth : 0
    const sideExtra = agentExtra + commentsExtra
    // Hug the field — only grow if user resized or email compose needs room
    let editorW = panelSize.w || rect.width
    let height = panelSize.h || Math.max(rect.height, 120)
    // Widen for sidebars; keep height stable to avoid huge spacer/layout thrash
    if (agentSidebarOpen || commentsSidebarOpen) {
      height = Math.max(height, Math.min(panelSize.h || 280, 360))
    }
    editorW = Math.min(
      window.innerWidth - margin * 2 - sideExtra,
      Math.max(200, editorW),
    )
    let width = editorW + sideExtra
    height = Math.min(window.innerHeight - margin * 2, Math.max(120, height))

    // Comments rail sits to the left of the editor; shift host left so the
    // editor column still hugs the field.
    let left = rect.left - commentsExtra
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
      // Real Docs editor only — not Forms/Sheets/etc. on the same host.
      if (!/(^|\.)docs\.google\.com$/i.test(location.hostname)) return false
      return /\/document\//i.test(location.pathname)
    } catch {
      return false
    }
  }

  function isLongFormSurface(field) {
    if (isGoogleDocsHost()) return true
    if (isGoogleFormsHost()) return true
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
    commentsSidebarOpen = false
    // Long enough to cover Google Forms' post-click focus/layout churn.
    bumpOutsideCloseSuppress(1200)

    panelSize = defaultPanelSize(field)

    const host = ensurePanel()
    // Always remount when opening — avoids blank/crashed iframes after extension reload.
    mountEditorFrame(host, { force: true })
    frameRecreateAttempts = 0
    coverField(field)
    hideOtherBadges(null)
    const badge = badgeByField.get(field)
    if (badge) badge.style.display = 'none'
    positionPanel(field)
    postInitToFrame()
    armFrameReadyWatchdog()
  }

  function fieldIndexOnPage(el) {
    const all = listEligibleInDocument()
    const idx = all.indexOf(el)
    return idx >= 0 ? idx : 0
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
        pagePath: pagePathname(),
        pageUrl: location.href,
        pageTitle: pageFormName(),
        fieldIndex: fieldIndexOnPage(field),
        initialText: readFieldText(field),
        autocomplete: attr(field, 'autocomplete'),
        fieldName: attr(field, 'name'),
        inputType: field instanceof HTMLInputElement ? field.type || '' : '',
        // Typed in the form box since the last document apply — open on that.
        preferFormText: userEditedFields.has(field),
        pageFields: collectPageFields(),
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
    agentSidebarOpen = false
    commentsSidebarOpen = false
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
            pagePath: pagePathname(),
            pageUrl: location.href,
            fieldIndex: target.field ? fieldIndexOnPage(target.field) : undefined,
            title: `Form · ${location.hostname}`.slice(0, 120),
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
      rememberUserCorrection(panelTarget.field)
      void persistDraft(panelTarget, text)
    }, 200)
  }

  function onFieldActivate(field) {
    if (!field) return
    // Badge only — open when the user clicks J (never auto-popup on focus).
    showBadgeFor(field)
  }

  function collectEligibleFields(root) {
    /** @type {Element[]} */
    const out = []
    root.querySelectorAll(FIELD_SEL).forEach((n) => {
      if (isEligibleField(n)) out.push(n)
    })
    return out
  }

  /** Fields the user changed in the form box. Document pulls must not overwrite these. */
  const userEditedFields = new WeakSet()
  /** Values this page session wrote with Autofill, so they can be cleared later. */
  const autofilledFields = new Map()
  const autofilledChoices = new Map()
  let clearAutofillButton = null
  let clearingAutofill = false
  let correctionTimer = null

  function choiceObservationFor(target) {
    if (!(target instanceof Element)) return null
    const control =
      target.closest?.('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"]') ||
      target
    for (const group of choiceGroups()) {
      if (!group.options.some((opt) => opt.el === control)) continue
      if (!group.question) return null
      return {
        label: group.question,
        question: group.question,
        value: group.selected.join(', '),
        kind: group.kind,
        options: group.options.map((opt) => opt.label).filter(Boolean),
        selected: group.selected,
        hostname: location.hostname,
        source: 'fill',
        corrected: true,
      }
    }
    return null
  }

  function rememberUserCorrection(target) {
    if (clearingAutofill) return
    try {
      const choice = choiceObservationFor(target)
      if (choice) {
        if (!choice.value) {
          chrome.runtime.sendMessage(
            { type: 'FORGET_APPLICANT_LABEL', label: choice.label },
            () => {
              void chrome.runtime.lastError
            },
          )
          return
        }
        chrome.runtime.sendMessage({ type: 'REMEMBER_APPLICANT_FIELDS', fields: [choice] }, () => {
          void chrome.runtime.lastError
        })
        return
      }
      const field = resolveFieldFromEventTarget(target)
      if (!field || shouldSkipProfileField(field)) return
      const obs = observationFromField(field, 'fill')
      if (!obs) return
      const stamp = autofilledFields.get(field)
      if (stamp && obs.value === stamp && !userEditedFields.has(field)) return
      if (stamp && obs.value !== stamp) {
        autofilledFields.delete(field)
        refreshClearAutofillButton()
      }
      obs.corrected = true
      chrome.runtime.sendMessage({ type: 'REMEMBER_APPLICANT_FIELDS', fields: [obs] }, () => {
        void chrome.runtime.lastError
      })
    } catch {
      /* ignore */
    }
  }

  function scheduleUserCorrection(target) {
    if (correctionTimer) clearTimeout(correctionTimer)
    correctionTimer = setTimeout(() => rememberUserCorrection(target), 400)
  }
  /** Last text we wrote from the document, so a later edit can flow in again once they match. */
  const lastDocApplied = new WeakMap()
  let docPullInFlight = false

  function noteUserEdit(target) {
    const field = resolveFieldFromEventTarget(target)
    if (field) userEditedFields.add(field)
  }

  function applyDocDrafts(drafts) {
    const fields = collectEligibleFields(document)
    for (const field of fields) {
      if (panelTarget?.field === field) continue
      const key = stableFieldKey(field)
      const text = drafts[key]
      if (typeof text !== 'string' || !text.trim()) continue
      const current = readFieldText(field)
      if (current === text) {
        lastDocApplied.set(field, text)
        userEditedFields.delete(field)
        continue
      }
      if (userEditedFields.has(field)) continue
      const active = document.activeElement
      if (active && (active === field || field.contains(active))) continue
      writeFieldText(field, text, isEmailField(field))
      lastDocApplied.set(field, text)
    }
  }

  /** Fill form boxes from the document. Does not open the editor. */
  function pullDocIntoFields() {
    if (isEditorDocumentPage() || document.hidden || docPullInFlight) return
    if (collectEligibleFields(document).length === 0) return
    docPullInFlight = true
    try {
      chrome.runtime.sendMessage(
        { type: 'PULL_FORM_PAGE_FROM_DOC', pagePrefix: pagePrefix() },
        (resp) => {
          docPullInFlight = false
          if (chrome.runtime.lastError || !resp?.ok || !resp.drafts) return
          applyDocDrafts(resp.drafts)
        },
      )
    } catch {
      docPullInFlight = false
    }
  }

  function restoreDrafts() {
    try {
      chrome.runtime.sendMessage(
        { type: 'GET_FORM_DRAFTS_FOR_PAGE', pagePrefix: pagePrefix() },
        (resp) => {
          if (chrome.runtime.lastError || !resp?.ok || !resp.drafts) return
          const drafts = resp.drafts
          const fields = collectEligibleFields(document)
          // Exact fieldKey only — never broadcast one draft onto every "Long Answer".
          for (const field of fields) {
            if (restoredFields.has(field)) continue
            const key = stableFieldKey(field)
            const draft = drafts[key]
            if (!draft?.plaintext) continue
            const current = readFieldText(field).trim()
            if (current) {
              restoredFields.add(field)
              continue
            }
            writeFieldText(field, draft.plaintext, isEmailField(field))
            restoredFields.add(field)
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
      frameReady = true
      frameRecreateAttempts = 0
      clearFrameReadyWatchdog()
      postInitToFrame()
      return
    }

    if (data.type === 'JOCUMENT_FORM_RELOAD') {
      const host = document.getElementById(PANEL_HOST_ID)
      if (host && panelTarget) {
        frameRecreateAttempts = 0
        mountEditorFrame(host, { force: true })
        armFrameReadyWatchdog()
      }
      return
    }

    if (data.type === 'JOCUMENT_FORM_APPLY') {
      if (!panelTarget) return
      const text = typeof data.text === 'string' ? data.text : ''
      const wrote = writeFieldText(panelTarget.field, text, panelTarget.isEmail)
      // CKEditor rejected the write. Leave the panel up so the draft stays on screen.
      if (wrote === false) return
      rememberUserCorrection(panelTarget.field)
      // Done pushed this to the document, so the box matches the doc again.
      userEditedFields.delete(panelTarget.field)
      lastDocApplied.set(panelTarget.field, text)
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
      return
    }

    if (data.type === 'JOCUMENT_FORM_COMMENTS_LAYOUT') {
      commentsSidebarOpen = Boolean(data.open)
      if (typeof data.commentsWidth === 'number' && data.commentsWidth > 120) {
        commentsSidebarWidth = Math.min(360, Math.max(180, data.commentsWidth))
      }
      bumpOutsideCloseSuppress(900)
      if (panelTarget) positionPanel(panelTarget.field)
    }
  })

  document.addEventListener(
    'input',
    (ev) => {
      if (!ev.isTrusted) return
      noteUserEdit(ev.target)
      scheduleUserCorrection(ev.target)
      scheduleProfileHarvest()
    },
    true,
  )

  document.addEventListener(
    'change',
    (ev) => {
      if (ev.isTrusted) rememberUserCorrection(ev.target)
      scheduleProfileHarvest()
    },
    true,
  )

  document.addEventListener(
    'blur',
    (ev) => {
      const t = ev.target
      if (!(t instanceof Element)) return
      if (t.matches?.('input, textarea, select, [role="checkbox"], [role="radio"]')) {
        if (userEditedFields.has(resolveFieldFromEventTarget(t)) || autofilledFields.has(resolveFieldFromEventTarget(t))) {
          rememberUserCorrection(t)
        }
        scheduleProfileHarvest()
      }
    },
    true,
  )

  document.addEventListener(
    'focusin',
    (ev) => {
      if (isOurUi(ev.target)) return
      const field = resolveFieldFromEventTarget(ev.target)
      if (field) onFieldActivate(field)
      else hideActiveBadge()
    },
    true,
  )

  document.addEventListener(
    'pointerdown',
    (ev) => {
      if (isOurUi(ev.target)) return
      const field = resolveFieldFromEventTarget(ev.target)
      if (field) onFieldActivate(field)
      else hideActiveBadge()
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
    ensureAutofillButton()
    if (panelTarget) return
    const ae = document.activeElement
    const field = resolveFieldFromEventTarget(ae)
    if (field) showBadgeFor(field)
  })
  try {
    mo.observe(document.documentElement, { childList: true, subtree: true })
  } catch {
    /* ignore */
  }

  // Initial restore (after SPA paint), then keep boxes on the latest document.
  setTimeout(requestAiTabName, 1400)
  setTimeout(requestAiTabName, 3200)
  let lastSeenPath = pagePathname()
  setInterval(() => {
    const path = pagePathname()
    if (path === lastSeenPath) return
    lastSeenPath = path
    resetAiTabNameIfPathChanged()
    setTimeout(requestAiTabName, 800)
    setTimeout(requestAiTabName, 2200)
  }, 400)
  window.addEventListener('popstate', () => {
    resetAiTabNameIfPathChanged()
    setTimeout(requestAiTabName, 800)
  })
  setTimeout(restoreDrafts, 300)
  setTimeout(restoreDrafts, 1200)
  setTimeout(restoreDrafts, 3000)
  setTimeout(ensureAutofillButton, 400)
  setTimeout(ensureAutofillButton, 1600)
  setTimeout(harvestApplicantProfile, 900)
  setTimeout(harvestApplicantProfile, 2800)
  setTimeout(syncNeopplyAccount, 700)
  setTimeout(syncNeopplyAccount, 2400)
  setTimeout(pullDocIntoFields, 800)
  setTimeout(pullDocIntoFields, 2500)
  setInterval(pullDocIntoFields, 4000)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pullDocIntoFields()
  })

  chrome.runtime?.onMessage?.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'PING_FORM_COPILOT') {
      sendResponse({
        ok: true,
        href: location.href,
        frame: window === window.top ? 'top' : 'iframe',
      })
      return true
    }
    if (msg?.type === 'SYNC_NEOPPLY') {
      sendResponse({ accessToken: readNeopplyAccessToken() })
      return true
    }
    if (msg?.type === 'AUTOFILL_WITH_PADDER') {
      if (window !== window.top) return false
      void autofillWithPadder().then((result) => sendResponse(result))
      return true
    }
    if (msg?.type === 'CLEAR_PADDER_AUTOFILL') {
      if (window !== window.top) return false
      void Promise.resolve(clearPadderAutofill()).then((result) => sendResponse(result))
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
