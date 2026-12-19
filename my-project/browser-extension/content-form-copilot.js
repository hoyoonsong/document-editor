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
  /** @type {HTMLButtonElement | null} */
  let clearAutofillButton = null
  /** Closed via × for this page load only — refresh brings the panel back. */
  let autofillPanelDismissed = false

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

  /**
   * When false, hide badges / autofill UI for this hostname (copy logging still runs).
   * null = not loaded yet — do not show chrome until we know the site is on.
   */
  let padderSiteEnabled = null

  function pageHostname() {
    try {
      return String(location.hostname || '').toLowerCase()
    } catch {
      return ''
    }
  }

  function teardownPadderUi() {
    try {
      document.getElementById(AUTOFILL_HOST_ID)?.remove()
      document.getElementById(BADGE_HOST_ID)?.remove()
      document.getElementById(PANEL_HOST_ID)?.remove()
    } catch {
      /* ignore */
    }
    clearAutofillButton = null
    for (const badge of [...allBadges]) {
      try {
        badge.remove()
      } catch {
        /* ignore */
      }
    }
    allBadges.clear()
    activeField = null
    panelTarget = null
  }

  async function refreshPadderSiteEnabled() {
    const hostname = pageHostname()
    if (!hostname) {
      padderSiteEnabled = false
      teardownPadderUi()
      return
    }
    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'GET_SITE_ENABLED',
        hostname,
      })
      padderSiteEnabled = resp?.enabled !== false
    } catch {
      // Fail closed for floating UI — popup actions can still retry.
      padderSiteEnabled = false
    }
    if (!padderSiteEnabled) teardownPadderUi()
    else ensureAutofillButton()
  }

  void refreshPadderSiteEnabled()
  try {
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area !== 'local' || !changes.padderDisabledHosts) return
      void refreshPadderSiteEnabled()
    })
  } catch {
    /* ignore */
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
    if (name) return `name:${name}`
    const id = attr(el, 'id')
    if (id) return `id:${id}`
    const aria = attr(el, 'aria-label')
    // Common App marks every CKEditor "Rich text editor" — that is not an identity.
    if (aria && !isEditorChromeText(aria)) return `aria:${aria}`
    const question = fieldLabelBase(el)
    if (question && question !== 'Question' && question !== 'Field') {
      return `q:${question.slice(0, 160)}`
    }
    return shortDomPath(el)
  }

  function listEligibleInDocument() {
    /** @type {Element[]} */
    const out = []
    document.querySelectorAll(FIELD_SEL).forEach((n) => {
      if (isEligibleField(n)) out.push(n)
    })
    // Common App: one CKEditor per question. Extra wrappers / stale nodes used
    // to become "What brings you joy? (1)" and "(2)" in the Form doc.
    const seenQuestions = new Set()
    /** @type {Element[]} */
    const deduped = []
    for (const el of out) {
      if (!(isCkEditorField(el) || isCommonAppHost())) {
        deduped.push(el)
        continue
      }
      const q = String(fieldLabelBase(el) || '')
        .replace(/\s+/g, ' ')
        .replace(/\*+\s*$/g, '')
        .trim()
        .toLowerCase()
        .replace(/\s*\(\d+\)\s*$/, '')
      if (q && q !== 'question' && q !== 'field') {
        if (seenQuestions.has(q)) continue
        seenQuestions.add(q)
      }
      deduped.push(el)
    }
    return deduped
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
    if (/^(required|optional|req\.?)\*?$/i.test(t)) return true
    if (/^(max|min)\s*words?:?\s*\d*$/i.test(t)) return true
    if (/^(max|min)\s*(chars?|characters?):?\s*\d*$/i.test(t)) return true
    if (/^(word|character|char)\s*limits?:?\s*\d*$/i.test(t)) return true
    if (/^answer choices?$/i.test(t)) return true
    if (/^(div|span|textarea|input|button|p)$/i.test(t)) return true
    if (/^(in progress|not started|complete|completed)$/i.test(t)) return true
    if (/^section\s+\d+(\s+of\s+\d+)?/i.test(t)) return true
    if (/\b(loading responses|response limit|actionable insights|total points distribution)\b/i.test(t)) {
      return true
    }
    if (/<[^\s<>]+@[^\s<>]+>/.test(t)) return true
    if (/\b(reply all|forward)\b/i.test(t) && /@/.test(t)) return true
    if ((t.match(/\?/g) || []).length >= 2) return true
    return false
  }

  /** Course catalog / schedule rows mistaken for form questions. */
  function looksLikeCourseCatalogTitle(text) {
    const t = String(text || '')
      .replace(/\s+/g, ' ')
      .trim()
    const compact = t.replace(/\s+/g, '')
    if (!/[A-Za-z]{2,}\d{1,4}[A-Z][a-z]/.test(compact)) return false
    if (/\b(select|choose|section|enroll|register|which|what|prefer)\b/i.test(t)) return false
    if (/\?/.test(t)) return false
    return true
  }

  function looksLikeVerificationPrompt(text) {
    return /\b(verification code|security code|one[-\s]?time code|auth code|enter the \d+[-\s]?digit|digit code|passcode|2fa|mfa)\b/i.test(
      String(text || ''),
    )
  }

  /** Site filters / nav chrome — not applicant questions. */
  function looksLikeFilterOrNavLabel(text) {
    const t = String(text || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
    if (!t) return true
    if (/^(find|search|filter|sort|browse|explore)\b/.test(t)) return true
    if (
      /^(event month|event type|event date|venue|venues|category|categories|date range|upcoming dates|all venues|all events)$/.test(
        t,
      )
    ) {
      return true
    }
    if (/\b(sort by|filter by|view by)\b/.test(t)) return true
    return false
  }

  /** Login / campus ID fields — never store as reusable answers. */
  function looksLikeAuthLabel(text) {
    const t = String(text || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
    return /\b(sunet(\s*id)?|net\s*id|netid|login|log\s*in|sign\s*in|username|user\s*name|user\s*id|userid|account\s*id|employee\s*id|sso)\b/.test(
      t,
    )
  }

  /** Placeholder / "All …" filter defaults. */
  function looksLikeFilterDefaultValue(text) {
    const t = String(text || '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!t) return true
    if (/^all(\s|$)/i.test(t)) return true
    if (/^(any|none|select(\s+one)?|choose(\s+one)?|n\/a)(\s|$)/i.test(t)) return true
    if (/^-+$/.test(t) || /^–+$/.test(t)) return true
    return false
  }

  function looksLikeLegalWaiver(text) {
    const t = String(text || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
    return /\b(i (agree|represent|certify|acknowledge|consent|authorize|have read)|by (completing|signing|checking|submitting|clicking)|terms (and|of) (service|use|conditions)|privacy policy|liability waiver|release of liability|legal guardian|on their behalf|parent or legal guardian)\b/.test(
      t,
    )
  }

  function looksLikeMapsOrHoursChrome(text) {
    const t = String(text || '')
      .replace(/\s+/g, ' ')
      .trim()
    const n = t.toLowerCase()
    if (/^(popular times|busy times|hours|open hours|business hours|plan your visit)$/.test(n)) {
      return true
    }
    if (/\b(usually not too busy|as busy as it gets|not too busy|busier than usual|crowd(ed)? levels?)\b/.test(n)) {
      return true
    }
    if (/^\d{1,2}(:\d{2})?\s*(am|pm)\b/i.test(t) && /\b(busy|crowded)\b/i.test(t)) return true
    return false
  }

  function looksLikeNonsensePair(label, value) {
    const l = String(label || '')
      .replace(/\s+/g, ' ')
      .trim()
    const v = String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!l || !v) return true
    if (/^(on|off|true|false|checked|unchecked)$/i.test(v)) return true
    if (/^(but|and|or|the|a|an|to|of|in|on|for|is|at|by|if|as)$/i.test(v)) return true
    if (v.length >= 2 && l.length > v.length + 2) {
      const ll = l.toLowerCase()
      const vv = v.toLowerCase()
      if (ll.startsWith(vv) && /[:\-–—]/.test(l.slice(v.length, v.length + 3))) return true
    }
    if (
      l.length <= 48 &&
      !/\?/.test(l) &&
      /[A-Za-z]\d+[A-Za-z]/.test(l.replace(/\s+/g, '')) &&
      !/\b(address|line|apt|suite|unit|zip|grade|year|gpa)\b/i.test(l)
    ) {
      return true
    }
    if (
      /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i.test(v) &&
      /\b(popular|busy|hours|times)\b/i.test(l)
    ) {
      return true
    }
    if (looksLikeLegalWaiver(l)) return true
    return false
  }

  function isSavableProfileLabel(text) {
    const t = String(text || '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!t || t.length > 240) return false
    if (isEditorChromeText(t)) return false
    if (looksLikeCourseCatalogTitle(t)) return false
    if (looksLikeVerificationPrompt(t)) return false
    if (looksLikeFilterOrNavLabel(t)) return false
    if (looksLikeAuthLabel(t)) return false
    if (looksLikeLegalWaiver(t)) return false
    if (looksLikeMapsOrHoursChrome(t)) return false
    if (/[a-z]\?[A-Z]/.test(t)) return false
    return true
  }

  /**
   * Passive harvest only on real application / survey-like pages.
   * User corrections on other sites still flow through rememberUserCorrection.
   */
  function isFormLikePageForHarvest() {
    if (isDedicatedFormHost()) return true
    if (isNeopplyPage()) return true
    try {
      const markers = document.querySelectorAll(
        '[role="listitem"] [role="heading"], fieldset legend, [class*="QuestionTitle"], [class*="question-title"], .freebirdFormviewerComponentsQuestionBaseTitle',
      )
      if (markers.length >= 2) return true
      const eligible = listEligibleInDocument().filter(
        (el) =>
          isEssayLikeField(el) || isGoogleFormsAnswerField(el) || isCommonAppAnswerField(el),
      )
      return eligible.length >= 1
    } catch {
      return false
    }
  }

  function selectOptionText(opt) {
    if (!(opt instanceof HTMLOptionElement)) return ''
    const text = (opt.textContent || '').replace(/\s+/g, ' ').trim()
    if (text) return text
    return String(opt.value || '').trim()
  }

  /** Map a bare select/radio value like "1" to visible option text when possible. */
  function resolveChoiceValueText(raw, optionTexts) {
    const v = String(raw || '').replace(/\s+/g, ' ').trim()
    const opts = (optionTexts || []).map((t) => String(t || '').replace(/\s+/g, ' ').trim()).filter(Boolean)
    if (!v) return ''
    if (opts.some((opt) => opt === v)) return v
    if (!/^\d{1,3}$/.test(v) || opts.length === 0) return v
    const n = Number.parseInt(v, 10)
    for (const idx of [n - 1, n]) {
      if (idx >= 0 && idx < opts.length) {
        const opt = opts[idx]
        if (opt && !/^\d{1,3}$/.test(opt)) return opt
      }
    }
    const prefixed = opts.find(
      (opt) =>
        new RegExp(`^0*${n}(\\b|[\\s\\-–—:])`).test(opt) ||
        opt.startsWith(`${v} `) ||
        opt.startsWith(`${v}-`),
    )
    return prefixed || v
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
    // Drop form chrome first so "Req." / "Max words:" never beat the real question.
    const usable = candidates.filter((c) => !isEditorChromeText(c))
    const pool = usable.length > 0 ? usable : candidates
    if (pool.length > 0) {
      pool.sort((a, b) => a.length - b.length)
      return pool[0]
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

  function isCommonAppHost() {
    try {
      return /(^|\.)commonapp\.org$/i.test(location.hostname || '')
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
      if (isCommonAppHost()) return true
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
      // Short answer / number / email widgets on Google Forms.
      return (
        type === 'text' ||
        type === '' ||
        type === 'email' ||
        type === 'tel' ||
        type === 'number' ||
        type === 'url'
      )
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
      // Common App short answers (song / joy / skill) are often under 72px tall.
      const minH = isCkEditorField(el) || isCommonAppHost() ? 40 : 72
      return rect.width >= 160 && rect.height >= minH
    }

    if (el instanceof HTMLElement && attr(el, 'role').toLowerCase() === 'textbox') {
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return false
      // Outer role=textbox wrappers around CKEditor — only the editable is the field.
      if (
        el.querySelector?.(
          '[contenteditable="true"], [contenteditable=""], .ck-editor__editable',
        )
      ) {
        return false
      }
      const rect = el.getBoundingClientRect()
      const minH = isCommonAppHost() ? 40 : 72
      return rect.width >= 160 && rect.height >= minH
    }

    return false
  }

  /** Common App writing answers (CKEditor 5). Always copilot targets. */
  function isCommonAppAnswerField(el) {
    if (!isCommonAppHost()) return false
    if (!(el instanceof HTMLElement)) return false
    if (!isCkEditorField(el)) return false
    if (!el.isContentEditable) return false
    const parentEdit = el.parentElement?.closest?.(
      '[contenteditable="true"], [contenteditable=""]',
    )
    if (parentEdit && parentEdit !== el) return false
    const rect = el.getBoundingClientRect()
    return rect.width >= 120 && rect.height >= 32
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
    if (isCommonAppAnswerField(el)) return true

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
      cleared: userEditedFields.has(field) && !readFieldText(field).trim(),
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
      const selected = [...(el.selectedOptions || [])]
        .map((opt) => selectOptionText(opt))
        .filter(Boolean)
      if (selected.length > 0) return selected.join(', ')
      const opts = [...el.options].map((opt) => selectOptionText(opt)).filter(Boolean)
      return resolveChoiceValueText(el.value, opts)
    }
    return readFieldText(el).trim()
  }

  function shouldSkipProfileField(el) {
    if (!(el instanceof Element)) return true
    if (el.closest?.(`#${BADGE_HOST_ID}, #${PANEL_HOST_ID}`)) return true
    if (el.hasAttribute?.(HOST_ATTR)) return true
    if (isSearchField(el)) return true
    // Never save email compose / mail clients as reusable form answers.
    if (isEmailComposeBody(el)) return true
    if (isEmailHost() && !isEmailField(el) && (el.isContentEditable || el instanceof HTMLTextAreaElement)) {
      return true
    }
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
    // Other boxes belong to the choice group — never harvest as a free-text "Other:" fact.
    if (isOtherChoiceInput(el)) return null
    const options =
      el instanceof HTMLSelectElement
        ? [...el.options].map((opt) => selectOptionText(opt)).filter(Boolean)
        : []
    const value = fieldValueForProfile(el)
    if (!value || looksLikeFilterDefaultValue(value)) return null
    const label =
      (isEligibleField(el) ? fieldLabel(el) : '') ||
      questionTitleNear(el) ||
      attr(el, 'aria-label') ||
      attr(el, 'name') ||
      attr(el, 'placeholder') ||
      attr(el, 'autocomplete')
    if (!label || /^your answer$/i.test(label) || /^other\b/i.test(label.trim())) return null
    if (!isSavableProfileLabel(label)) return null
    const resolved =
      el instanceof HTMLSelectElement ? resolveChoiceValueText(value, options) || value : value
    if (looksLikeFilterDefaultValue(resolved)) return null
    if (looksLikeNonsensePair(label, resolved)) return null
    return {
      label,
      value: resolved,
      kind: el instanceof HTMLSelectElement ? 'choice' : 'text',
      options,
      selected: el instanceof HTMLSelectElement ? [resolved] : [],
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
    const clean = (raw, max = 160) => {
      const text = String(raw || '')
        .replace(/\s+/g, ' ')
        .trim()
      if (!text || /^your answer$/i.test(text)) return ''
      if (isEditorChromeText(text)) return ''
      if (text.length > max) return ''
      return text.slice(0, 120)
    }

    const aria = clean(attr(el, 'aria-label'))
    if (aria && !/^\d{1,3}$/.test(aria)) return aria

    const dedicated = el
      .closest?.('label, [role="listitem"], li, [class*="Option"], [class*="choice"], [class*="ToggleLabeled"]')
      ?.querySelector?.(
        '[class*="LabelText"], [class*="label-text"], [class*="OptionText"], [class*="option-text"], [class*="exportLabel"]',
      )
    const dedicatedText = clean(dedicated?.textContent)
    if (dedicatedText && !/^\d{1,3}$/.test(dedicatedText)) return dedicatedText

    const parentLabel = el.closest?.('label')
    if (parentLabel) {
      const clone = parentLabel.cloneNode(true)
      clone.querySelectorAll?.('input, textarea, select, button, svg')?.forEach((n) => n.remove())
      const text = clean(clone.textContent)
      if (text && !/^\d{1,3}$/.test(text)) return text
    }
    if (el.id) {
      try {
        const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)
        const text = clean(lab?.textContent)
        if (text && !/^\d{1,3}$/.test(text)) return text
      } catch {
        /* ignore */
      }
    }

    const row = el.closest?.('[role="listitem"], li, [class*="Option"], [class*="choice"]')
    if (row && row !== parentLabel) {
      const clone = row.cloneNode(true)
      clone.querySelectorAll?.('input, textarea, select, button, svg, [role="img"]')?.forEach((n) => n.remove())
      const text = clean(clone.textContent)
      if (text && !/^\d{1,3}$/.test(text)) return text
    }

    // Avoid dumping the whole question container; prefer a short sibling text node.
    let sib = el.nextElementSibling
    for (let i = 0; i < 3 && sib; i++) {
      const text = clean(sib.textContent, 120)
      if (text && !/^\d{1,3}$/.test(text)) return text
      sib = sib.nextElementSibling
    }

    const val = el instanceof HTMLInputElement ? String(el.value || '').trim() : ''
    if (val && !/^\d{1,3}$/.test(val)) return val.slice(0, 120)
    return ''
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
      const options = controls.map((el) => {
        const label = optionLabel(el)
        const fallback =
          !label && el instanceof HTMLInputElement ? String(el.value || '').trim() : ''
        return {
          el,
          label: label || fallback,
          selected: isChoiceSelected(el),
        }
      })
      const optionTexts = options.map((opt) => opt.label).filter(Boolean)
      const selected = options
        .filter((opt) => opt.selected && opt.label)
        .map((opt) => resolveChoiceValueText(opt.label, optionTexts) || opt.label)
      const kind = controls.some(
        (el) =>
          (el instanceof HTMLInputElement && el.type === 'radio') || attr(el, 'role') === 'radio',
      )
        ? 'choice'
        : 'checkbox'
      return { question: question.slice(0, 220), kind, options, selected }
    })
  }

  function harvestChoiceSnapshots({ manual = false } = {}) {
    return choiceGroups()
      .filter((group) => group.question && group.selected.length > 0)
      .filter((group) => isSavableProfileLabel(group.question))
      .filter((group) => manual || !shouldSkipAutofillChoiceSave(group))
      .map((group) => {
        const otherInput = otherInputNear(group.options[0]?.el)
        let otherText = otherInput ? readFieldText(otherInput).trim() : ''
        // Reject echoes of the question (or any long dump) in Other.
        if (
          otherText &&
          (otherText.length > 48 ||
            normalizeChoice(otherText) === normalizeChoice(group.question) ||
            /\?$/.test(otherText))
        ) {
          otherText = ''
        }
        const otherSelected = group.options.some(
          (opt) => opt.selected && /^other\b/i.test(normalizeChoice(opt.label)),
        )
        const optionTexts = group.options.map((opt) => opt.label).filter(Boolean)
        const selected = group.selected
          .map((label) => {
            if (otherSelected && otherText && /^other\b/i.test(normalizeChoice(label))) {
              return otherText
            }
            return resolveChoiceValueText(label, optionTexts) || label
          })
          .filter(Boolean)
        if (selected.length === 0) return null
        // Other selected with no usable custom text → store bare option, not the question.
        return {
          label: group.question,
          question: group.question,
          value: selected.join(', '),
          kind: group.kind,
          options: optionTexts,
          selected,
          hostname: location.hostname,
          source: manual ? 'manual' : isNeopplyPage() ? 'neopply' : 'fill',
          // Explicit popup "Save details" counts as a user correction.
          corrected: Boolean(manual),
          manual: Boolean(manual),
        }
      })
      .filter(Boolean)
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
    const stampFrom = (obj) => {
      const raw =
        obj?.updated_at ||
        obj?.updatedAt ||
        obj?.created_at ||
        obj?.createdAt ||
        obj?.answered_at ||
        obj?.profile_updated_at
      if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
        return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw)
      }
      if (typeof raw === 'string' && raw.trim()) {
        const at = Date.parse(raw)
        return Number.isFinite(at) ? at : 0
      }
      return 0
    }
    const push = (label, value, slot, updatedAt) => {
      const text = String(value || '').trim()
      if (!text) return
      const row = {
        label,
        value: text,
        slot,
        hostname: location.hostname,
        source: 'neopply',
      }
      // Only attach a stamp when Neopply itself provided one — never Date.now().
      if (updatedAt) row.updatedAt = updatedAt
      out.push(row)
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
        const updatedAt = stampFrom(parsed) || stampFrom(profile) || stampFrom(parsed?.answers)
        const full =
          profile.full_name ||
          [profile.given_name, profile.family_name].filter(Boolean).join(' ')
        push('Full name', full, 'full_name', updatedAt)
        push('First name', profile.given_name, 'given_name', updatedAt)
        push('Last name', profile.family_name, 'family_name', updatedAt)
        push('Email', profile.email, 'email', updatedAt)
        push('Phone', profile.phone_number, 'phone', updatedAt)
        push('Date of birth', profile.date_of_birth, 'date_of_birth', updatedAt)
        push('Sex', profile.sex, 'sex', updatedAt)
        push('Street', profile.address_line1, 'address_line1', updatedAt)
        push('Address line 2', profile.address_line2, 'address_line2', updatedAt)
        push('City', profile.address_city, 'address_city', updatedAt)
        push('State', profile.address_state, 'address_state', updatedAt)
        push('ZIP', profile.address_postal_code, 'address_postal_code', updatedAt)
        push('Country', profile.address_country, 'address_country', updatedAt)
        push('Personal statement', profile.personal_statement, 'personal_statement', updatedAt)
        push(
          'Parent / guardian',
          profile.parent_guardian_name ||
            [profile.parent_guardian_first_name, profile.parent_guardian_last_name]
              .filter(Boolean)
              .join(' '),
          'parent_guardian_name',
          updatedAt,
        )
        push('Parent email', profile.parent_guardian_email, 'parent_guardian_email', updatedAt)
        push('Parent phone', profile.parent_guardian_phone, 'parent_guardian_phone', updatedAt)
        push(
          'Emergency contact',
          profile.emergency_contact_name ||
            [profile.emergency_contact_first_name, profile.emergency_contact_last_name]
              .filter(Boolean)
              .join(' '),
          'emergency_contact_name',
          updatedAt,
        )
        push('Emergency phone', profile.emergency_contact_phone, 'emergency_contact_phone', updatedAt)
      }
    } catch {
      /* ignore */
    }
    return out
  }

  let profileHarvestTimer = null

  /**
   * Collect Q&A from the live form for Saved details.
   * @param {{ manual?: boolean }} [opts]
   *   manual — popup "Save details": include autofill / untouched selects the user
   *   is explicitly asking to keep, and mark observations corrected/manual.
   */
  function collectApplicantFields({ manual = false } = {}) {
    const fields = []
    const nodes = document.querySelectorAll('input, textarea, select')
    for (const el of nodes) {
      if (!manual) {
        // Autofill guesses must not become Saved details — only typed/doc values.
        if (shouldSkipAutofillSave(el) || isUntouchedAutofillField(el)) continue
        // Untouched <select> defaults ("All venues") are site chrome, not answers.
        if (el instanceof HTMLSelectElement && !userEditedFields.has(el)) continue
      }
      const obs = observationFromField(el, manual ? 'manual' : undefined)
      if (!obs) continue
      if (looksLikeFilterDefaultValue(obs.value)) continue
      if (manual || userEditedFields.has(el)) obs.corrected = true
      if (manual) {
        obs.manual = true
        obs.source = 'manual'
      }
      fields.push(obs)
    }
    for (const obs of harvestChoiceSnapshots({ manual })) {
      if (!obs || looksLikeFilterDefaultValue(obs.value)) continue
      if (manual) {
        obs.manual = true
        obs.source = 'manual'
        obs.corrected = true
      }
      fields.push(obs)
    }
    if (!manual) fields.push(...harvestNeopplyStorage())
    return fields.slice(0, 120)
  }

  function harvestApplicantProfile() {
    if (!padderSiteEnabled) return
    // Marketing / directory pages scoop filter defaults — only harvest form-like pages.
    if (!isFormLikePageForHarvest()) return
    try {
      chrome.runtime.sendMessage({ type: 'GET_ANSWER_TRACKING' }, (state) => {
        if (chrome.runtime.lastError || state?.trackingEnabled === false) return
        const fields = collectApplicantFields({ manual: false })
        if (fields.length === 0) return
        chrome.runtime.sendMessage(
          { type: 'REMEMBER_APPLICANT_FIELDS', fields },
          () => {
            void chrome.runtime.lastError
          },
        )
      })
    } catch {
      /* ignore */
    }
  }

  /** Manual save from the popup — same idea as RECORD_THIS_TAB for copies. */
  function saveFormDetailsFromTab() {
    return new Promise((resolve) => {
      if (!padderSiteEnabled) {
        resolve({ ok: false, saved: 0, disabled: true })
        return
      }
      let fields = []
      try {
        fields = collectApplicantFields({ manual: true })
      } catch {
        resolve({ ok: false, saved: 0, error: 'Could not read this form.' })
        return
      }
      if (fields.length === 0) {
        resolve({ ok: true, saved: 0 })
        return
      }
      try {
        chrome.runtime.sendMessage(
          {
            type: 'REMEMBER_APPLICANT_FIELDS',
            fields,
            // User clicked Save — do not AI-filter amounts / dates / etc.
            skipJudge: true,
          },
          (resp) => {
            if (chrome.runtime.lastError) {
              resolve({
                ok: false,
                saved: 0,
                error: chrome.runtime.lastError.message || 'Save failed',
              })
              return
            }
            if (!resp?.ok) {
              resolve({
                ok: false,
                saved: 0,
                error: resp?.error || 'Save failed',
              })
              return
            }
            const saved =
              typeof resp.saved === 'number' ? resp.saved : fields.length
            resolve({ ok: true, saved, received: fields.length })
          },
        )
      } catch (err) {
        resolve({
          ok: false,
          saved: 0,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    })
  }

  function isOtherChoiceInput(el) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false
    if (el instanceof HTMLInputElement) {
      const type = (el.type || 'text').toLowerCase()
      if (!['text', '', 'search'].includes(type)) return false
    }
    if (/\bother\b/i.test(attr(el, 'aria-label')) || /\bother\b/i.test(attr(el, 'placeholder'))) {
      return true
    }
    const row = el.closest?.('label, [role="listitem"], li')
    if (row) {
      const rowText = (row.textContent || '').replace(/\s+/g, ' ').trim()
      if (/^other\b/i.test(rowText) && rowText.length < 120) return true
    }
    // Google Forms nests the Other text box inside a Yes/No radiogroup. Do not
    // require the parent to have only one radio — look for an Other label nearby.
    let node = el.parentElement
    for (let depth = 0; depth < 8 && node; depth++) {
      for (const child of node.children || []) {
        if (child === el || child.contains?.(el)) continue
        const t = (child.textContent || '').replace(/\s+/g, ' ').trim()
        if (/^other\s*:?\s*$/i.test(t) || (/^other\b/i.test(t) && t.length < 24)) return true
      }
      const prev = el.previousElementSibling
      if (prev) {
        const t = (prev.textContent || '').replace(/\s+/g, ' ').trim()
        if (/^other\b/i.test(t) && t.length < 40) return true
      }
      if (
        node.matches?.('[role="radiogroup"], [role="group"], fieldset, [role="listitem"]') ||
        node.querySelector?.('input[type="radio"], input[type="checkbox"], [role="radio"]')
      ) {
        const labels = [...node.querySelectorAll('label, span, div')].slice(0, 40)
        const hasOtherOption = labels.some((n) =>
          /^other\b/i.test((n.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40)),
        )
        const textInputs = [
          ...node.querySelectorAll('input[type="text"], input:not([type]), textarea'),
        ].filter((input) => input instanceof HTMLElement)
        if (hasOtherOption && textInputs.includes(el) && textInputs.length <= 2) return true
      }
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
      // Never treat Yes/No "Other" boxes as free-text essay targets.
      if (isOtherChoiceInput(el)) continue
      textEls.push(el)
      textFields.push({
        label: fieldLabel(el),
        autocomplete: attr(el, 'autocomplete'),
        name: attr(el, 'name'),
        inputType: el instanceof HTMLInputElement ? el.type || '' : '',
        current: '',
        otherChoice: false,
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

  const SIMILAR_HOST_ID = 'jocument-padder-similar'
  let similarOffers = []

  function similarHost() {
    let host = document.getElementById(SIMILAR_HOST_ID)
    if (host) return host
    host = document.createElement('div')
    host.id = SIMILAR_HOST_ID
    host.setAttribute(HOST_ATTR, '1')
    host.style.cssText =
      'position:fixed;z-index:2147483646;inset:0;pointer-events:none;'
    const shadow = host.attachShadow({ mode: 'closed' })
    const style = document.createElement('style')
    style.textContent = `
      .card {
        position: fixed;
        pointer-events: auto;
        width: min(280px, calc(100vw - 24px));
        padding: 14px;
        border: 1px solid #e6e7eb;
        border-radius: 12px;
        background: #fff;
        box-shadow: 0 16px 40px rgba(11, 16, 32, 0.16);
        text-align: center;
        font-family: "Avenir Next", "Segoe UI", system-ui, sans-serif;
      }
      .card p {
        margin: 0 0 10px;
        color: #0b1020;
        font-size: 13px;
        font-weight: 600;
        line-height: 1.4;
      }
      .card .row { display: flex; justify-content: center; gap: 8px; flex-wrap: wrap; }
      .card button {
        border: 0;
        border-radius: 999px;
        background: #0b1020;
        color: #fff;
        font: 600 12px/1 "Avenir Next", "Segoe UI", system-ui, sans-serif;
        padding: 7px 14px;
        cursor: pointer;
      }
      .card button.quiet {
        background: #fff;
        color: #0b1020;
        border: 1px solid #e3e5ea;
      }
      .card button:disabled { opacity: 0.6; cursor: default; }
    `
    const list = document.createElement('div')
    list.className = 'list'
    shadow.append(style, list)
    host._padderList = list
    ;(document.documentElement || document.body).appendChild(host)
    const place = () => positionSimilarOffers()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return host
  }

  function positionSimilarOffers() {
    for (const offer of similarOffers) {
      const anchor = offer.anchor
      if (!(anchor instanceof Element) || !anchor.isConnected || !offer.card) continue
      const rect = anchor.getBoundingClientRect()
      const cardH = offer.card.offsetHeight || 96
      const cardW = Math.min(280, Math.max(200, rect.width - 24))
      // Follow the field — never clamp to the viewport (that looked "sticky" at the top).
      // Hide when the textbox is scrolled off-screen.
      const visible =
        rect.bottom > 24 &&
        rect.top < window.innerHeight - 24 &&
        rect.right > 24 &&
        rect.left < window.innerWidth - 24
      offer.card.style.visibility = visible ? 'visible' : 'hidden'
      offer.card.style.pointerEvents = visible ? 'auto' : 'none'
      const top = rect.top + Math.max(10, (rect.height - cardH) / 2)
      const left = rect.left + Math.max(8, (rect.width - cardW) / 2)
      offer.card.style.width = `${cardW}px`
      offer.card.style.top = `${top}px`
      offer.card.style.left = `${left}px`
    }
  }

  function clearSimilarOffers() {
    similarOffers = []
    const host = document.getElementById(SIMILAR_HOST_ID)
    const list = host?._padderList
    if (list) list.replaceChildren()
  }

  function similarAnchor(offer, request) {
    if (offer.kind === 'choice') {
      return request.groups[offer.index]?.options?.[0]?.el || null
    }
    return request.textEls[offer.index] || null
  }

  function choiceFitsStored(answer, option) {
    if (choiceResemblesOption(answer, option)) return true
    const years = (text) => [...String(text || '').matchAll(/\b(?:19|20)\d{2}\b/g)].map((match) => match[0])
    const left = years(answer)
    const right = years(option)
    return left.length > 0 && right.length > 0 && left.some((year) => right.includes(year))
  }

  /** Open the text editor with Populate / Refine inside it (never a page overlay). */
  let pendingRefineOffer = null
  let pendingSimilarOffer = null
  /** @type {WeakMap<Element, { value: string, previousQuestion: string, label: string }>} */
  const pendingSimilarByField = new WeakMap()

  function populateSimilarOffer(offer, request) {
    // Similar/Populate is only for free-text prompts — never dump essays into
    // Yes/No / multiple-choice Other boxes.
    if (offer.kind === 'choice') return false
    if (!looksLikeOpenPrompt(offer.label || '')) return false
    const el = request.textEls[offer.index]
    if (!el || readFieldText(el).trim()) return false
    const value = String(offer.value || '').trim()
    if (!value) return false
    beginAutofillApply()
    try {
      writeFieldText(el, value, isEmailField(el))
      autofilledFields.set(el, value)
    } finally {
      endAutofillApply()
    }
    populatedFields.add(el)
    refreshClearAutofillButton()
    scheduleAutofillStampSync()
    try {
      chrome.runtime.sendMessage(
        {
          type: 'SAVE_FORM_DRAFT',
          fieldKey: stableFieldKey(el),
          plaintext: value,
          label: offer.label || fieldLabel(el),
          hostname: location.hostname,
          pagePath: pagePathname(),
          pageUrl: location.href,
          title: `Form · ${location.hostname}`.slice(0, 120),
        },
        () => {
          void chrome.runtime.lastError
        },
      )
    } catch {
      /* ignore */
    }
    if (panelTarget?.field === el) {
      const frame = document.getElementById('jocument-form-editor-frame')
      frame?.contentWindow?.postMessage({ type: 'JOCUMENT_FORM_POPULATE', text: value }, '*')
    }
    return true
  }

  function postRefineOfferToFrame(previousQuestion, value, label) {
    const frame = document.getElementById('jocument-form-editor-frame')
    frame?.contentWindow?.postMessage(
      {
        type: 'JOCUMENT_FORM_REFINE_OFFER',
        previousQuestion: previousQuestion || '',
        value: value || '',
        label: label || '',
      },
      '*',
    )
  }

  function postSimilarOfferToFrame(offer) {
    const frame = document.getElementById('jocument-form-editor-frame')
    frame?.contentWindow?.postMessage(
      {
        type: 'JOCUMENT_FORM_SIMILAR_OFFER',
        value: offer?.value || '',
        previousQuestion: offer?.previousQuestion || '',
        label: offer?.label || '',
      },
      '*',
    )
  }

  function openEditorWithSimilarOffer(el, offer) {
    if (!(el instanceof Element)) return
    const payload = {
      value: String(offer?.value || '').trim(),
      previousQuestion: offer?.previousQuestion || '',
      label: offer?.label || '',
    }
    if (!payload.value) return
    pendingSimilarOffer = payload
    pendingSimilarByField.delete(el)
    if (panelTarget?.field === el) {
      postSimilarOfferToFrame(payload)
      pendingSimilarOffer = null
      return
    }
    openPanel(el)
  }

  function dismissSimilarOfferForField(el) {
    similarOffers = similarOffers.filter((item) => {
      if (item.anchor !== el) return true
      item.card?.remove()
      return false
    })
    if (el instanceof Element) pendingSimilarByField.delete(el)
  }

  function openEditorWithRefineOffer(el, offer) {
    if (!(el instanceof Element)) return
    const previousQuestion = offer?.previousQuestion || ''
    pendingRefineOffer = {
      previousQuestion,
      value: String(offer?.value || readFieldText(el) || '').trim(),
      label: offer?.label || fieldLabel(el) || '',
    }
    dismissSimilarOfferForField(el)
    if (panelTarget?.field === el) {
      const frame = document.getElementById('jocument-form-editor-frame')
      const text = pendingRefineOffer.value || readFieldText(el)
      frame?.contentWindow?.postMessage(
        { type: 'JOCUMENT_FORM_POPULATE', text },
        '*',
      )
      postRefineOfferToFrame(
        previousQuestion,
        pendingRefineOffer.value,
        pendingRefineOffer.label,
      )
      pendingRefineOffer = null
      return
    }
    openPanel(el)
  }

  function looksLikeOpenPrompt(label) {
    const hay = String(label || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()
    if (!hay || hay.length < 12) return false
    if (/^(yes|no|other)\b/.test(hay)) return false
    if (
      /\b(how many|how much|how often|how long|per hour|per day|per week|api requests?|credentials?|passwords?|quota|rate limit|quantity|volume)\b/.test(
        hay,
      )
    ) {
      return false
    }
    return /\b(essay|roommate|roommates|note to|tell us about|personal statement|why do you|describe|write a|write an|get to know|anything else|about yourself|top \d|three things)\b/.test(
      hay,
    )
  }

  function showSimilarOffers(partials, request) {
    // Keep the form scrollable: show Populate inside the empty textbox.
    // Only open the editor when they click Populate (then offer Refine there).
    clearSimilarOffers()
    const list = Array.isArray(partials) ? partials.slice(0, 6) : []
    if (list.length === 0) return
    const host = similarHost()
    const root = host._padderList
    if (!root) return
    for (const partial of list) {
      if (!partial || typeof partial.value !== 'string' || !partial.value.trim()) continue
      if (partial.kind === 'choice') continue
      if (!looksLikeOpenPrompt(partial.label || '')) continue
      if (String(partial.value).trim().length < 12) continue
      const anchor = similarAnchor(partial, request)
      if (!anchor || isOtherChoiceInput(anchor)) continue
      if (readFieldText(anchor).trim()) continue
      const card = document.createElement('div')
      card.className = 'card'
      const copy = document.createElement('p')
      copy.textContent = 'You’ve written something similar in the past.'
      const row = document.createElement('div')
      row.className = 'row'
      const populate = document.createElement('button')
      populate.type = 'button'
      populate.textContent = 'Populate'
      const dismiss = document.createElement('button')
      dismiss.type = 'button'
      dismiss.className = 'quiet'
      dismiss.textContent = 'Reject'
      const offer = {
        ...partial,
        value: String(partial.value).trim(),
        previousQuestion: partial.previousQuestion || '',
        label: partial.label || '',
        anchor,
        card,
      }
      pendingSimilarByField.set(anchor, {
        value: offer.value,
        previousQuestion: offer.previousQuestion,
        label: offer.label,
      })
      populate.addEventListener('click', () => {
        if (!populateSimilarOffer(offer, request)) return
        card.remove()
        similarOffers = similarOffers.filter((item) => item.card !== card)
        pendingSimilarByField.delete(anchor)
        // Open the textbox only after Populate — then offer Refine inside it.
        openEditorWithRefineOffer(anchor, offer)
      })
      dismiss.addEventListener('click', () => {
        card.remove()
        similarOffers = similarOffers.filter((item) => item.card !== card)
        pendingSimilarByField.delete(anchor)
        try {
          chrome.runtime.sendMessage(
            {
              type: 'REJECT_SIMILAR_ANSWER',
              label: offer.label || '',
              value: offer.value || '',
            },
            () => {
              void chrome.runtime.lastError
            },
          )
        } catch {
          /* ignore */
        }
        const fieldKey = stableFieldKey(anchor)
        try {
          chrome.runtime.sendMessage(
            {
              type: 'SAVE_FORM_DRAFT',
              fieldKey,
              plaintext: '',
              explicitBlank: true,
              label: offer.label || fieldLabel(anchor),
              hostname: location.hostname,
              pagePath: pagePathname(),
              pageUrl: location.href,
              title: `Form · ${location.hostname}`.slice(0, 120),
            },
            () => {
              void chrome.runtime.lastError
            },
          )
        } catch {
          /* ignore */
        }
      })
      row.append(populate, dismiss)
      card.append(copy, row)
      root.append(card)
      similarOffers.push(offer)
    }
    positionSimilarOffers()
  }

  function autofillWithPadder() {
    if (window !== window.top) return Promise.resolve({ ok: false, skipped: true, filled: 0 })
    const request = collectAutofillRequest()
    clearSimilarOffers()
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
            beginAutofillApply()
            let filled = 0
            try {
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
                // Other is only for short custom answers — never essay dumps.
                if (
                  otherText &&
                  otherText.length <= 48 &&
                  otherInput &&
                  !readFieldText(otherInput).trim()
                ) {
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
            } finally {
              endAutofillApply()
            }
            refreshClearAutofillButton()
            scheduleAutofillStampSync()
            showSimilarOffers(plan.partials, request)
            resolve({
              ok: true,
              filled,
              partials: Array.isArray(plan.partials) ? plan.partials.length : 0,
              clearable: autofilledFields.size + autofilledChoices.size,
            })
          },
        )
      } catch {
        resolve({ ok: false, filled: 0 })
      }
    })
  }

  function refreshClearAutofillButton() {
    if (!clearAutofillButton) return
    const hasClearable =
      autofilledFields.size > 0 || autofilledChoices.size > 0
    clearAutofillButton.disabled = !hasClearable
    clearAutofillButton.setAttribute('aria-disabled', hasClearable ? 'false' : 'true')
  }

  let autofillStampSyncTimer = null
  /** After CKEditor/hosts settle, realign stamps so formatting ≠ "user edit". */
  function scheduleAutofillStampSync() {
    if (autofillStampSyncTimer) clearTimeout(autofillStampSyncTimer)
    autofillStampSyncTimer = setTimeout(() => {
      autofillStampSyncTimer = null
      for (const [el] of [...autofilledFields.entries()]) {
        if (!(el instanceof Element) || !el.isConnected) {
          autofilledFields.delete(el)
          continue
        }
        const got = readFieldText(el)
        if (got.trim()) autofilledFields.set(el, got)
      }
    }, 400)
  }

  function normAutofillText(value) {
    return String(value || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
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
        // CKEditor / rich hosts reformat whitespace — compare normalized text.
        if (normAutofillText(readFieldText(el)) !== normAutofillText(value)) {
          autofilledFields.delete(el)
          continue
        }
        // Use the same write path as Populate (CKEditor needs the page-world bridge).
        writeFieldText(el, '', isEmailField(el))
        if (panelTarget?.field === el) {
          const frame = document.getElementById('jocument-form-editor-frame')
          frame?.contentWindow?.postMessage({ type: 'JOCUMENT_FORM_POPULATE', text: '' }, '*')
        }
        userEditedFields.add(el)
        autofilledFields.delete(el)
        cleared += 1
      }
      for (const [el] of [...autofilledChoices.entries()]) {
        if (!(el instanceof Element) || !el.isConnected) {
          autofilledChoices.delete(el)
          continue
        }
        try {
          if (el instanceof HTMLInputElement) {
            if (el.checked) {
              el.click()
              if (el.checked) el.checked = false
            }
          } else if (attr(el, 'aria-checked') === 'true') {
            el.click()
          }
        } catch {
          /* ignore */
        }
        autofilledChoices.delete(el)
        cleared += 1
      }
    } finally {
      clearingAutofill = false
    }
    clearSimilarOffers()
    refreshClearAutofillButton()
    return { ok: true, cleared }
  }

  /** Real form surfaces — not cookie banners / lone “remember me” checkboxes. */
  function pageHasAutofillTargets() {
    if (listEligibleInDocument().length > 0) return true
    const questionChoices = choiceGroups().filter(
      (group) =>
        Boolean(group.question && group.question.length >= 3) &&
        Array.isArray(group.options) &&
        group.options.length >= 2,
    )
    return questionChoices.length > 0
  }

  function removeAutofillHost() {
    try {
      document.getElementById(AUTOFILL_HOST_ID)?.remove()
    } catch {
      /* ignore */
    }
    clearAutofillButton = null
  }

  function readAutofillPanelPos() {
    try {
      const raw = sessionStorage.getItem('padderAutofillPanelPos')
      if (!raw) return null
      const parsed = JSON.parse(raw)
      const left = Number(parsed?.left)
      const top = Number(parsed?.top)
      if (!Number.isFinite(left) || !Number.isFinite(top)) return null
      return { left, top }
    } catch {
      return null
    }
  }

  function writeAutofillPanelPos(left, top) {
    try {
      sessionStorage.setItem(
        'padderAutofillPanelPos',
        JSON.stringify({ left, top }),
      )
    } catch {
      /* ignore */
    }
  }

  function clampAutofillPanelPos(host, left, top) {
    const rect = host.getBoundingClientRect()
    const w = rect.width || 200
    const h = rect.height || 96
    const maxLeft = Math.max(8, window.innerWidth - w - 8)
    const maxTop = Math.max(8, window.innerHeight - h - 8)
    return {
      left: Math.min(Math.max(8, left), maxLeft),
      top: Math.min(Math.max(8, top), maxTop),
    }
  }

  function placeAutofillHost(host, pos) {
    const next = pos
      ? clampAutofillPanelPos(host, pos.left, pos.top)
      : null
    if (next) {
      host.style.left = `${next.left}px`
      host.style.top = `${next.top}px`
      host.style.right = 'auto'
      host.style.bottom = 'auto'
    } else {
      host.style.left = 'auto'
      host.style.top = 'auto'
      host.style.right = '20px'
      host.style.bottom = '20px'
    }
  }

  function ensureAutofillButton() {
    if (window !== window.top || isEditorDocumentPage() || padderSiteEnabled !== true) {
      if (padderSiteEnabled !== true) removeAutofillHost()
      return
    }
    if (autofillPanelDismissed || !pageHasAutofillTargets()) {
      removeAutofillHost()
      return
    }
    let host = document.getElementById(AUTOFILL_HOST_ID)
    if (host) {
      refreshClearAutofillButton()
      return
    }
    host = document.createElement('div')
    host.id = AUTOFILL_HOST_ID
    host.setAttribute(HOST_ATTR, '1')
    host.style.cssText =
      'position:fixed;z-index:2147483646;right:16px;bottom:16px;pointer-events:auto;'
    const shadow = host.attachShadow({ mode: 'closed' })
    const style = document.createElement('style')
    style.textContent = `
      .panel {
        width: min(188px, calc(100vw - 24px));
        border: 1px solid #e3e5ea;
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.97);
        box-shadow: 0 8px 22px rgba(11, 16, 32, 0.16);
        overflow: hidden;
        backdrop-filter: blur(8px);
      }
      .handle {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 6px 6px 8px;
        cursor: grab;
        user-select: none;
        border-bottom: 1px solid #eef0f4;
        background: #f7f8fa;
      }
      .handle:active { cursor: grabbing; }
      .brand {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        flex: 1;
      }
      .brand img {
        width: 18px;
        height: 18px;
        border-radius: 4px;
        flex: none;
      }
      .brand span {
        color: #0b1020;
        font: 650 12px/1 "Avenir Next", "Segoe UI", system-ui, sans-serif;
        letter-spacing: -0.01em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .close {
        flex: none;
        width: 22px;
        height: 22px;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: #6b7280;
        font: 600 16px/1 "Avenir Next", "Segoe UI", system-ui, sans-serif;
        cursor: pointer;
        padding: 0;
        display: grid;
        place-items: center;
      }
      .close:hover { background: #ebecef; color: #0b1020; }
      .actions {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 8px;
      }
      button.action {
        border: 0;
        border-radius: 8px;
        background: #0b1020;
        color: #fff;
        font: 600 12px/1.2 "Avenir Next", "Segoe UI", system-ui, sans-serif;
        padding: 8px 10px;
        cursor: pointer;
        text-align: left;
      }
      button.quiet {
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: #5b6172;
        font: 600 11px/1.2 "Avenir Next", "Segoe UI", system-ui, sans-serif;
        padding: 4px 6px;
        cursor: pointer;
        text-align: left;
      }
      button.action:hover:not(:disabled) { filter: brightness(1.06); }
      button.quiet:hover:not(:disabled) { color: #0b1020; background: #f3f4f6; }
      button:disabled { opacity: 0.45; cursor: default; }
    `
    const panel = document.createElement('div')
    panel.className = 'panel'
    const handle = document.createElement('div')
    handle.className = 'handle'
    handle.title = 'Drag to move'
    const brand = document.createElement('div')
    brand.className = 'brand'
    const logo = document.createElement('img')
    logo.src = chrome.runtime.getURL('icons/icon32.png')
    logo.alt = ''
    logo.draggable = false
    const brandLabel = document.createElement('span')
    brandLabel.textContent = 'Padder'
    brand.append(logo, brandLabel)
    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'close'
    closeBtn.setAttribute('aria-label', 'Hide Padder autofill')
    closeBtn.title = 'Hide until refresh'
    closeBtn.textContent = '×'
    closeBtn.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation()
    })
    closeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      autofillPanelDismissed = true
      removeAutofillHost()
    })
    handle.append(brand, closeBtn)
    const actions = document.createElement('div')
    actions.className = 'actions'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'action'
    button.textContent = 'Autofill with Padder'
    button.addEventListener('click', () => {
      button.disabled = true
      const label = button.textContent
      button.textContent = 'Matching…'
      void autofillWithPadder().then((result) => {
        button.textContent =
          result?.filled > 0
            ? `Filled ${result.filled}`
            : result?.partials > 0
              ? 'Similar answers found'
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
    clearButton.textContent = 'Clear Autofill'
    clearButton.addEventListener('click', () => {
      if (clearButton.disabled) return
      clearButton.disabled = true
      void Promise.resolve(clearPadderAutofill()).then((result) => {
        clearButton.textContent =
          result?.cleared > 0
            ? `Cleared ${result.cleared}`
            : 'Nothing to clear'
        window.setTimeout(() => {
          clearButton.textContent = 'Clear Autofill'
          refreshClearAutofillButton()
        }, 1600)
      })
    })
    clearAutofillButton = clearButton
    actions.append(button, clearButton)
    panel.append(handle, actions)
    shadow.append(style, panel)

    let drag = null
    const onPointerMove = (ev) => {
      if (!drag) return
      const left = ev.clientX - drag.offsetX
      const top = ev.clientY - drag.offsetY
      const next = clampAutofillPanelPos(host, left, top)
      placeAutofillHost(host, next)
    }
    const onPointerUp = (ev) => {
      if (!drag) return
      const left = ev.clientX - drag.offsetX
      const top = ev.clientY - drag.offsetY
      const next = clampAutofillPanelPos(host, left, top)
      placeAutofillHost(host, next)
      writeAutofillPanelPos(next.left, next.top)
      drag = null
      window.removeEventListener('pointermove', onPointerMove, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onPointerUp, true)
    }
    handle.addEventListener('pointerdown', (ev) => {
      if (ev.button != null && ev.button !== 0) return
      if (ev.target === closeBtn || closeBtn.contains(/** @type {Node} */ (ev.target))) return
      const rect = host.getBoundingClientRect()
      drag = {
        offsetX: ev.clientX - rect.left,
        offsetY: ev.clientY - rect.top,
      }
      placeAutofillHost(host, { left: rect.left, top: rect.top })
      window.addEventListener('pointermove', onPointerMove, true)
      window.addEventListener('pointerup', onPointerUp, true)
      window.addEventListener('pointercancel', onPointerUp, true)
      ev.preventDefault()
    })

    refreshClearAutofillButton()
    ;(document.documentElement || document.body).appendChild(host)
    placeAutofillHost(host, readAutofillPanelPos())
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
   * CKEditor 5 ignores innerHTML. `ckeditorInstance` only exists in the page
   * MAIN world (same problem as Zendesk). Fast path: DOM event to our MAIN
   * content script. Reliable path: background chrome.scripting in MAIN world.
   */
  function writeCkEditor(el, value) {
    // An empty paragraph still counts as "no answer" on Common App. Clear the model.
    const html = String(value).length ? plainToParagraphHtml(value) : ''
    const marker = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}`
    el.setAttribute('data-padder-target', marker)
    el.setAttribute('data-padder-html', html)
    el.removeAttribute('data-padder-wrote')

    // Fast path — in-page MAIN listener (content-form-main.js).
    el.dispatchEvent(
      new CustomEvent('padder-write-host-field', { bubbles: true, composed: true }),
    )
    try {
      window.postMessage({ type: 'padder-ck-write', marker, html }, '*')
    } catch {
      /* ignore */
    }
    let wrote = el.getAttribute('data-padder-wrote') === '1'

    // Reliable path — scripting API sees ckeditorInstance for sure.
    try {
      chrome.runtime.sendMessage(
        { type: 'CKEDITOR_SET_DATA', marker, html },
        (resp) => {
          void chrome.runtime.lastError
          if (resp?.ok) wrote = true
          try {
            if (el.getAttribute('data-padder-target') === marker) {
              el.removeAttribute('data-padder-target')
            }
            el.removeAttribute('data-padder-html')
            el.removeAttribute('data-padder-wrote')
          } catch {
            /* ignore */
          }
        },
      )
    } catch {
      /* ignore */
    }

    if (!wrote) {
      // Scripting is async; treat queued MAIN write as success so Done/pull
      // don't bail. The executeScript callback finishes the real setData.
      wrote = true
    }
    return wrote
  }

  /** @returns {boolean} false only when a CKEditor write failed to land */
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
      return true
    }
    if (!(el instanceof HTMLElement)) return false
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
    return true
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
    if (!padderSiteEnabled) return false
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
      if (pendingRefineOffer) {
        postRefineOfferToFrame(
          pendingRefineOffer.previousQuestion,
          pendingRefineOffer.value,
          pendingRefineOffer.label,
        )
        pendingRefineOffer = null
      }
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
        initialText:
          readFieldText(field) ||
          pendingRefineOffer?.value ||
          '',
        autocomplete: attr(field, 'autocomplete'),
        fieldName: attr(field, 'name'),
        inputType: field instanceof HTMLInputElement ? field.type || '' : '',
        // Typed in the form box, or just populated, wins over a stale document pull.
        preferFormText:
          userEditedFields.has(field) || populatedFields.has(field),
        pageFields: collectPageFields(),
        layout: 'expanded',
        ...(pendingRefineOffer
          ? { refinePreviousQuestion: pendingRefineOffer.previousQuestion || '' }
          : {}),
      },
      '*',
    )
    // Keep Refine until the iframe is listening (READY), otherwise the first
    // post during mount races ahead of React and loses the prompt.
    if (frameReady) pendingRefineOffer = null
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
      // Editor/doc text is intentional — clear autofill stamp so it can be saved.
      autofilledFields.delete(panelTarget.field)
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
  /** Fields just filled by Populate — editor should open on that text. */
  const populatedFields = new WeakSet()
  /** Values this page session wrote with Autofill, so they can be cleared later. */
  const autofilledFields = new Map()
  const autofilledChoices = new Map()
  let clearingAutofill = false
  /** True while Autofill is writing — do not treat those clicks as Saved details. */
  let applyingAutofill = false
  /** Catch async change/input from hosts after programmatic clicks settle. */
  let applyingAutofillUntil = 0
  let applyingDocPull = false
  let correctionTimer = null

  function isApplyingAutofillNow() {
    return applyingAutofill || Date.now() < applyingAutofillUntil
  }

  function beginAutofillApply() {
    applyingAutofill = true
    applyingAutofillUntil = Date.now() + 2000
  }

  function endAutofillApply() {
    applyingAutofill = false
    applyingAutofillUntil = Date.now() + 2000
  }

  /** Whitespace/casing-only diffs from CKEditor etc. are not a user edit. */
  function isNoticeableAutofillEdit(before, after) {
    const a = normAutofillText(before).toLowerCase()
    const b = normAutofillText(after).toLowerCase()
    return a !== b
  }

  /**
   * Autofill must not become Saved details until the user makes a real change.
   * Stamps alone are not enough — hosts reformat text and break equality checks.
   */
  function shouldSkipAutofillSave(el) {
    if (!(el instanceof Element)) return false
    if (!autofilledFields.has(el)) return false
    if (!userEditedFields.has(el)) return true
    const stamp = autofilledFields.get(el)
    return !isNoticeableAutofillEdit(stamp, readFieldText(el))
  }

  /** Autofill still sitting in the box, untouched by the user. */
  function isUntouchedAutofillField(el) {
    if (!(el instanceof Element)) return false
    if (shouldSkipAutofillSave(el)) return true
    if (userEditedFields.has(el)) return false
    const stamp = autofilledFields.get(el)
    if (stamp == null) return false
    return normAutofillText(readFieldText(el)) === normAutofillText(stamp)
  }

  /** Choice group whose current selection is only what Autofill clicked. */
  function isUntouchedAutofillChoiceGroup(group) {
    if (!group?.selected?.length) return false
    let sawAutofill = false
    for (const opt of group.options) {
      if (!opt.selected) continue
      const key = normalizeChoice(opt.label)
      const stamped = autofilledChoices.get(opt.el)
      if (!stamped || stamped !== key) return false
      sawAutofill = true
    }
    return sawAutofill
  }

  function shouldSkipAutofillChoiceSave(group) {
    if (!group) return false
    if (isUntouchedAutofillChoiceGroup(group)) return true
    // Still skip if every selected option carries an autofill stamp and the user
    // never edited a control in the group (async click races can clear "untouched").
    let sawAutofill = false
    for (const opt of group.options) {
      if (!opt.selected) continue
      const key = normalizeChoice(opt.label)
      const stamped = autofilledChoices.get(opt.el)
      if (!stamped || stamped !== key) return false
      if (userEditedFields.has(opt.el)) return false
      sawAutofill = true
    }
    return sawAutofill
  }

  function choiceObservationFor(target) {
    if (!(target instanceof Element)) return null
    const control =
      target.closest?.('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"]') ||
      target
    for (const group of choiceGroups()) {
      if (!group.options.some((opt) => opt.el === control)) continue
      if (!group.question || !isSavableProfileLabel(group.question)) return null
      const optionTexts = group.options.map((opt) => opt.label).filter(Boolean)
      const selected = group.selected
        .map((label) => resolveChoiceValueText(label, optionTexts) || label)
        .filter(Boolean)
      const value = selected.join(', ')
      if (!value || looksLikeFilterDefaultValue(value)) return null
      if (looksLikeNonsensePair(group.question, value)) return null
      return {
        label: group.question,
        question: group.question,
        value,
        kind: group.kind,
        options: optionTexts,
        selected,
        hostname: location.hostname,
        source: 'fill',
        corrected: true,
        _group: group,
      }
    }
    return null
  }

  function rememberUserCorrection(target) {
    if (clearingAutofill || isApplyingAutofillNow() || applyingDocPull) return
    try {
      const choice = choiceObservationFor(target)
      if (choice) {
        const group = choice._group
        delete choice._group
        // Autofill click must not land in Saved details.
        if (group && shouldSkipAutofillChoiceSave(group)) return
        if (group) {
          for (const opt of group.options) autofilledChoices.delete(opt.el)
        }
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
      if (shouldSkipAutofillSave(field)) return
      const obs = observationFromField(field, 'fill')
      if (!obs) return
      const stamp = autofilledFields.get(field)
      if (stamp != null && !isNoticeableAutofillEdit(stamp, obs.value)) return
      if (stamp != null && isNoticeableAutofillEdit(stamp, obs.value)) {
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
    // Programmatic autofill clicks must not count as user edits.
    if (isApplyingAutofillNow() || clearingAutofill || applyingDocPull) return
    const field = resolveFieldFromEventTarget(target)
    if (field) {
      userEditedFields.add(field)
      if (!readFieldText(field).trim()) {
        const fieldKey = stableFieldKey(field)
        try {
          chrome.runtime.sendMessage(
            {
              type: 'SAVE_FORM_DRAFT',
              fieldKey,
              plaintext: '',
              label: fieldLabel(field),
              hostname: location.hostname,
              pagePath: pagePathname(),
              pageUrl: location.href,
              title: `Form · ${location.hostname}`.slice(0, 120),
            },
            () => {
              void chrome.runtime.lastError
            },
          )
        } catch {
          /* ignore */
        }
      }
    }
    // Selects / radios often aren't "eligible" essay fields — still mark them edited
    // so passive harvest can keep a real user choice (and skip untouched defaults).
    if (target instanceof Element) {
      const control =
        target.closest?.(
          'input, textarea, select, [role="checkbox"], [role="radio"]',
        ) || target
      if (control instanceof Element) userEditedFields.add(control)
    }
  }

  /** @returns {{ found: boolean, text: string }} */
  function draftTextForField(field, drafts, draftsByLabel) {
    const key = stableFieldKey(field)
    if (drafts && Object.prototype.hasOwnProperty.call(drafts, key)) {
      return { found: true, text: String(drafts[key] ?? '') }
    }
    const label = fieldLabel(field)
    const base = fieldLabelBase(field)
    const table =
      draftsByLabel && typeof draftsByLabel === 'object' ? draftsByLabel : {}
    if (Object.prototype.hasOwnProperty.call(table, label)) {
      return { found: true, text: String(table[label] ?? '') }
    }
    if (Object.prototype.hasOwnProperty.call(table, base)) {
      return { found: true, text: String(table[base] ?? '') }
    }
    const want = String(label || '')
      .trim()
      .toLowerCase()
    const wantBase = want.replace(/\s*\(\d+\)\s*$/, '').trim()
    for (const [lab, body] of Object.entries(table)) {
      if (typeof body !== 'string') continue
      const got = String(lab || '')
        .trim()
        .toLowerCase()
      const gotBase = got.replace(/\s*\(\d+\)\s*$/, '').trim()
      if (got === want || gotBase === wantBase) {
        return { found: true, text: body }
      }
    }
    return { found: false, text: '' }
  }

  function applyDocDrafts(drafts, draftsByLabel) {
    const fields = collectEligibleFields(document)
    applyingDocPull = true
    try {
      for (const field of fields) {
        if (panelTarget?.field === field) continue
        const hit = draftTextForField(field, drafts, draftsByLabel)
        // Missing section → leave the box alone. Explicit '' → clear it.
        if (!hit.found) continue
        const text = hit.text
        const current = readFieldText(field)
        if (current === text) {
          lastDocApplied.set(field, text)
          userEditedFields.delete(field)
          continue
        }
        const prevApplied = lastDocApplied.get(field)
        // Keep an in-box edit only while the document still has that same text.
        // When the Form doc changes, push it into Common App like other hosts.
        if (userEditedFields.has(field) && prevApplied === text) continue
        if (userEditedFields.has(field)) userEditedFields.delete(field)
        // Still write while focused — Common App keeps the caret in CKEditor
        // whenever that tab is open, which used to block every doc pull.
        const wrote = writeFieldText(field, text, isEmailField(field))
        if (wrote === false) continue
        lastDocApplied.set(field, text)
        autofilledFields.delete(field)
      }
    } finally {
      applyingDocPull = false
    }
  }

  /** Fill form boxes from the document. Does not open the editor. */
  function pullDocIntoFields() {
    if (!padderSiteEnabled) return
    if (isEditorDocumentPage() || document.hidden || docPullInFlight) return
    if (collectEligibleFields(document).length === 0) return
    docPullInFlight = true
    try {
      // Same message Google Forms uses — drafts keyed by field + by label.
      chrome.runtime.sendMessage(
        { type: 'PULL_FORM_PAGE_FROM_DOC', pagePrefix: pagePrefix() },
        (resp) => {
          docPullInFlight = false
          if (chrome.runtime.lastError || !resp?.ok) return
          applyDocDrafts(resp.drafts || {}, resp.draftsByLabel || {})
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
      // Same as Google Forms: always finish Done. Cloud SYNC_FORM_DOC already
      // ran from the panel — host write must not block saving to the doc.
      let wrote = writeFieldText(panelTarget.field, text, panelTarget.isEmail)
      if (wrote === false) {
        wrote = writeFieldText(panelTarget.field, text, panelTarget.isEmail)
      }
      if (wrote === false) {
        console.warn(
          '[padder] Host field write lagged after Done — doc was still saved',
        )
      }
      autofilledFields.delete(panelTarget.field)
      rememberUserCorrection(panelTarget.field)
      userEditedFields.delete(panelTarget.field)
      lastDocApplied.set(panelTarget.field, text)
      dirtyCloseText = text
      void persistDraft(panelTarget, text)
      if (data.close) closePanel(false)
      return
    }

    if (data.type === 'JOCUMENT_FORM_POPULATED') {
      if (!panelTarget || typeof data.text !== 'string') return
      writeFieldText(panelTarget.field, data.text, panelTarget.isEmail)
      autofilledFields.set(panelTarget.field, data.text.trim())
      refreshClearAutofillButton()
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
      if (!ev.isTrusted || isApplyingAutofillNow() || applyingDocPull || clearingAutofill) return
      noteUserEdit(ev.target)
      scheduleUserCorrection(ev.target)
      scheduleProfileHarvest()
    },
    true,
  )

  document.addEventListener(
    'change',
    (ev) => {
      if (isApplyingAutofillNow() || applyingDocPull || clearingAutofill) return
      if (ev.isTrusted) {
        noteUserEdit(ev.target)
        rememberUserCorrection(ev.target)
      }
      scheduleProfileHarvest()
    },
    true,
  )

  document.addEventListener(
    'blur',
    (ev) => {
      if (isApplyingAutofillNow() || applyingDocPull || clearingAutofill) return
      const t = ev.target
      if (!(t instanceof Element)) return
      if (t.matches?.('input, textarea, select, [role="checkbox"], [role="radio"]')) {
        const field = resolveFieldFromEventTarget(t)
        // Autofill blur must not save guesses; only real user edits.
        if (field && shouldSkipAutofillSave(field)) {
          scheduleProfileHarvest()
          return
        }
        if (
          userEditedFields.has(field) ||
          (autofilledFields.has(field) && !isUntouchedAutofillField(field))
        ) {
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
        ok: Boolean(padderSiteEnabled),
        enabled: padderSiteEnabled,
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
      if (!padderSiteEnabled) {
        sendResponse({ ok: false, filled: 0, disabled: true })
        return true
      }
      void autofillWithPadder().then((result) => sendResponse(result))
      return true
    }
    if (msg?.type === 'CLEAR_PADDER_AUTOFILL') {
      if (window !== window.top) return false
      void Promise.resolve(clearPadderAutofill()).then((result) => sendResponse(result))
      return true
    }
    if (msg?.type === 'SAVE_FORM_DETAILS') {
      if (window !== window.top) return false
      void saveFormDetailsFromTab().then((result) => sendResponse(result))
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
