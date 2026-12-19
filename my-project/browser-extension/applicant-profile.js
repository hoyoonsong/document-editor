/**
 * Applicant profile memory for the form copilot.
 * Loaded by the MV3 service worker via importScripts.
 */
;(() => {
  const PROFILE_KEY = 'padderApplicantProfile'
  const TRACK_KEY = 'padderTrackAnswersAcrossForms'
  /** Cleared facts that must not be re-harvested until the user edits them again. */
  const FORGOTTEN_KEY = 'padderForgottenFacts'
  const MAX_ANSWERS = 160
  const MAX_FORGOTTEN = 400
  const NOT_A_NAME =
    /^(location|address|email|e mail|phone|name|yes|no|n\/a|none|other|city|state|country|zip|answer|field)$/i
  const MAX_VALUE = 4000

  const SLOT_LABELS = {
    full_name: 'Name',
    given_name: 'First name',
    family_name: 'Last name',
    email: 'Email',
    phone: 'Phone',
    date_of_birth: 'Date of birth',
    sex: 'Sex',
    address: 'Address',
    address_line1: 'Street',
    address_line2: 'Address line 2',
    address_city: 'City',
    address_state: 'State',
    address_postal_code: 'ZIP',
    address_country: 'Country',
    school: 'School',
    major: 'Major',
    grade: 'Grade',
    organization: 'Organization',
    linkedin: 'LinkedIn',
    website: 'Website',
    personal_statement: 'Personal statement',
    parent_guardian_name: 'Parent / guardian',
    parent_guardian_email: 'Parent email',
    parent_guardian_phone: 'Parent phone',
    emergency_contact_name: 'Emergency contact',
    emergency_contact_phone: 'Emergency phone',
  }

  const AUTOCOMPLETE_SLOTS = {
    name: 'full_name',
    'given-name': 'given_name',
    'additional-name': 'given_name',
    'family-name': 'family_name',
    email: 'email',
    tel: 'phone',
    'tel-national': 'phone',
    bday: 'date_of_birth',
    sex: 'sex',
    'street-address': 'address_line1',
    'address-line1': 'address_line1',
    'address-line2': 'address_line2',
    'address-level2': 'address_city',
    'address-level1': 'address_state',
    'postal-code': 'address_postal_code',
    country: 'address_country',
    'country-name': 'address_country',
    organization: 'organization',
  }

  function emptyProfile() {
    return { version: 2, slots: {}, answers: [] }
  }

  function cleanText(value) {
    return String(value || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, MAX_VALUE)
  }

  function normalizeLabel(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\w\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  function looksLikeEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  }

  function looksLikePhone(value) {
    const digits = value.replace(/\D/g, '')
    return digits.length >= 7 && digits.length <= 15 && /^[\d\s()+.\-]+$/.test(value)
  }

  function wordCount(value) {
    return cleanText(value).split(/\s+/).filter(Boolean).length
  }

  function looksLikeSentence(value) {
    const text = cleanText(value)
    return wordCount(text) > 6 || /[.!?]/.test(text) || text.length > 80
  }

  function isJunkValue(value) {
    if (!value) return true
    // N/A / none are valid form answers (e.g. map to No). Still reject as identity slots.
    if (/^(null|undefined|-|—)$/i.test(value)) return true
    return false
  }

  function isSlotJunkValue(value) {
    if (isJunkValue(value)) return true
    return /^(n\/a|na|none|not provided|no answer)$/i.test(String(value || '').trim())
  }

  function isJunkLabel(label) {
    const n = normalizeLabel(label)
    if (!n) return true
    if (
      /^(answer|answer choices?|choices?|options?|field|your answer|input|textarea|text|search|query|other|message body|mail body|compose|subject|to|cc|bcc)$/.test(
        n,
      )
    ) {
      return true
    }
    // Form chrome / constraints — not real questions.
    if (/^(max|min)\s*(words?|chars?|characters?|length)$/.test(n)) return true
    if (/^(max|min)\s*(words?|chars?|characters?)\s*\d*$/.test(n)) return true
    if (/^(word|character|char)\s*limits?$/.test(n)) return true
    if (/^(req|required|optional|mandatory)$/.test(n)) return true
    if (/^\d+\s*(words?|chars?|characters?)(\s*(max|min|limit))?$/.test(n)) return true
    if (/\b(password|passwd|otp|captcha|cvv|ssn|social security)\b/.test(n)) return true
    if (/^section\s+\d+(\s+of\s+\d+)?(\s*\(\d+\))?$/.test(n)) return true
    return false
  }

  /** Email thread / compose chrome scraped as a "question". */
  function looksLikeEmailChrome(label) {
    const t = String(label || '')
    if (/<[^\s<>]+@[^\s<>]+>/.test(t)) return true
    if (/\bmailto:/i.test(t)) return true
    if (
      /\b(reply all|reply|forward)\b/i.test(t) &&
      (/\b(inbox|sent|drafts|unread|forward|reply all)\b/i.test(t) || /@/.test(t))
    ) {
      return true
    }
    if (
      /\b(mon|tue|wed|thu|fri|sat|sun)\s+\d{1,2}\/\d{1,2}\/\d{2,4}\b/i.test(t) &&
      (/@/.test(t) || /\b(reply|forward)\b/i.test(t))
    ) {
      return true
    }
    return false
  }

  /** Google Forms / survey UI noise, not a real prompt. */
  function looksLikeUiChrome(label) {
    const t = String(label || '')
      .replace(/\s+/g, ' ')
      .trim()
    const n = normalizeLabel(t)
    if (!n) return true
    if (
      /\b(loading responses|response limit|actionable insights|total points distribution|generate actionable|summary of responses|once surpassed)\b/.test(
        n,
      )
    ) {
      return true
    }
    if (/\b(learn more|press enter to|keyboard shortcuts|rich text editor)\b/.test(n)) return true
    if (/^section\s+\d+(\s+of\s+\d+)?/.test(n)) return true
    // Several distinct questions mashed into one scraped blob.
    if ((t.match(/\?/g) || []).length >= 2) return true
    // "class?Have" / "valuePoint values" style scrapes.
    if (/[a-z]\?[A-Z]/.test(t)) return true
    if (t.length > 48 && /[a-z][A-Z][a-z].+[a-z][A-Z]/.test(t)) return true
    return false
  }

  /** Course catalog rows (e.g. DESIGN141Design Methods) mistaken for questions. */
  function looksLikeCourseCatalogTitle(label) {
    const t = String(label || '')
      .replace(/\s+/g, ' ')
      .trim()
    const compact = t.replace(/\s+/g, '')
    if (!/[A-Za-z]{2,}\d{1,4}[A-Z][a-z]/.test(compact)) return false
    if (/\b(select|choose|section|enroll|register|which|what|prefer)\b/i.test(t)) return false
    if (/\?/.test(t)) return false
    return true
  }

  function looksLikeVerificationPrompt(label) {
    const n = normalizeLabel(label)
    return /\b(verification code|security code|one time code|auth code|enter the \d+\s*digit|digit code|passcode|2fa|mfa)\b/.test(
      n,
    )
  }

  /** Site filters / nav chrome — not applicant questions. */
  function looksLikeFilterOrNavLabel(label) {
    const n = normalizeLabel(label)
    if (!n) return true
    if (/^(find|search|filter|sort|browse|explore)\b/.test(n)) return true
    if (
      /^(event month|event type|event date|venue|venues|category|categories|date range|upcoming dates|all venues|all events)$/.test(
        n,
      )
    ) {
      return true
    }
    if (/\b(sort by|filter by|view by)\b/.test(n)) return true
    return false
  }

  /** Login / campus ID fields — never store as reusable answers. */
  function looksLikeAuthLabel(label) {
    const n = normalizeLabel(label)
    return /\b(sunet(\s*id)?|net\s*id|netid|login|log\s*in|sign\s*in|username|user\s*name|user\s*id|userid|account\s*id|employee\s*id|sso)\b/.test(
      n,
    )
  }

  /** Placeholder / "All …" filter defaults. */
  function looksLikeFilterDefaultValue(value) {
    const t = cleanText(value)
    if (!t) return true
    if (/^all(\s|$)/i.test(t)) return true
    if (/^(any|none|select(\s+one)?|choose(\s+one)?|n\/a)(\s|$)/i.test(t)) return true
    if (/^-+$/.test(t) || /^–+$/.test(t)) return true
    return false
  }

  /** Waivers / “I agree” legalese — not reusable answers. */
  function looksLikeLegalWaiver(label) {
    const n = normalizeLabel(label)
    return /\b(i (agree|represent|certify|acknowledge|consent|authorize|have read)|by (completing|signing|checking|submitting|clicking)|terms (and|of) (service|use|conditions)|privacy policy|liability waiver|release of liability|legal guardian|on their behalf|parent or legal guardian)\b/.test(
      n,
    )
  }

  /** Google Maps / business “Popular times” chrome. */
  function looksLikeMapsOrHoursChrome(label) {
    const t = cleanText(label)
    const n = normalizeLabel(t)
    if (/^(popular times|busy times|hours|open hours|business hours|plan your visit)$/.test(n)) {
      return true
    }
    if (/\b(usually not too busy|as busy as it gets|not too busy|busier than usual|crowd(ed)? levels?)\b/.test(n)) {
      return true
    }
    // "1 PM: Usually not too busy"
    if (/^\d{1,2}(:\d{2})?\s*(am|pm)\b/i.test(t) && /\b(busy|crowded)\b/i.test(t)) return true
    return false
  }

  /** Raw checkbox DOM values, stopwords, or answers copied from the label. */
  function looksLikeNonsensePair(label, value) {
    const l = cleanText(label)
    const v = cleanText(value)
    if (!l || !v) return true
    // Checkbox state leaked as the answer.
    if (/^(on|off|true|false|checked|unchecked)$/i.test(v)) return true
    // Tiny stopword / fragment answers.
    if (/^(but|and|or|the|a|an|to|of|in|on|for|is|at|by|if|as)$/i.test(v)) return true
    // Answer is just a prefix of the scraped label (Maps hour chips).
    if (v.length >= 2 && l.length > v.length + 2) {
      const ll = l.toLowerCase()
      const vv = v.toLowerCase()
      if (ll.startsWith(vv) && /[:\-–—]/.test(l.slice(v.length, v.length + 3))) return true
    }
    // "Shared0 files" style UI scraps — digit glued inside a short non-question.
    if (
      l.length <= 48 &&
      !/\?/.test(l) &&
      /[A-Za-z]\d+[A-Za-z]/.test(l.replace(/\s+/g, '')) &&
      !/\b(address|line|apt|suite|unit|zip|grade|year|gpa)\b/i.test(l)
    ) {
      return true
    }
    // Day-of-week alone under hours/popular-times labels.
    if (
      /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i.test(v) &&
      /\b(popular|busy|hours|times)\b/i.test(l)
    ) {
      return true
    }
    // Legal blob + boolean-ish answer already handled; also drop long waiver labels.
    if (looksLikeLegalWaiver(l)) return true
    return false
  }

  function isEmailHostname(hostname) {
    const host = String(hostname || '')
    return (
      /(^|\.)(outlook\.(office|live|cloud)\.|office\.com|mail\.google\.com|gmail\.com|mail\.yahoo\.com|proton\.me|icloud\.com)/i.test(
        host,
      ) || /outlook/i.test(host)
    )
  }

  /** Only persist answers that look like real form Q&A — not mail, chrome, or catalog rows. */
  function isSavableQuestionLabel(label) {
    const t = cleanText(label)
    if (!t || isJunkLabel(t)) return false
    if (t.length > 240) return false
    if (looksLikeEmailChrome(t)) return false
    if (looksLikeUiChrome(t)) return false
    if (looksLikeCourseCatalogTitle(t)) return false
    if (looksLikeVerificationPrompt(t)) return false
    if (looksLikeFilterOrNavLabel(t)) return false
    if (looksLikeAuthLabel(t)) return false
    if (looksLikeLegalWaiver(t)) return false
    if (looksLikeMapsOrHoursChrome(t)) return false
    return true
  }

  /**
   * Prefer visible option text over bare indexes ("1", "01") from radios/selects.
   */
  function resolveAnswerText(value, options, selected) {
    let v = cleanText(value)
    const opts = Array.isArray(options)
      ? options.map((item) => cleanText(item)).filter(Boolean)
      : []
    const sels = Array.isArray(selected)
      ? selected.map((item) => cleanText(item)).filter(Boolean)
      : []

    const selectedLooksReal =
      sels.length > 0 && !/^\d{1,3}(\s*,\s*\d{1,3})*$/.test(sels.join(', '))
    if (/^\d{1,3}$/.test(v) && selectedLooksReal) return sels.join(', ')

    if (opts.length > 0 && /^\d{1,3}$/.test(v)) {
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
          opt.startsWith(`${v}-`) ||
          opt.startsWith(`${v} –`) ||
          opt.startsWith(`${v} —`),
      )
      if (prefixed) return prefixed
    }

    if (sels.length === 1 && /^\d{1,3}$/.test(v) && !/^\d{1,3}$/.test(sels[0])) {
      return sels[0]
    }

    // Multi-select: if value is indexes but selected has labels, prefer selected.
    if (selectedLooksReal && /^[\d\s,]+$/.test(v) && v !== sels.join(', ')) {
      return sels.join(', ')
    }

    return v
  }

  function questionLabel(obs) {
    const label = normalizeLabel(obs.label || '')
    if (label && !isJunkLabel(obs.label)) return label
    return normalizeLabel([obs.name, obs.placeholder, obs.autocomplete].filter(Boolean).join(' '))
  }

  function classifySlot(obs) {
    const autocomplete = String(obs.autocomplete || '')
      .toLowerCase()
      .split(/\s+/)
      .pop()
    if (autocomplete && AUTOCOMPLETE_SLOTS[autocomplete]) {
      return AUTOCOMPLETE_SLOTS[autocomplete]
    }

    const type = String(obs.inputType || '').toLowerCase()
    if (type === 'email') return 'email'
    if (type === 'tel') return 'phone'

    const hay = questionLabel(obs)
    if (!hay) {
      if (looksLikeEmail(cleanText(obs.value))) return 'email'
      return null
    }

    const parentish = /\b(parent|guardian|mother|father)\b/.test(hay)
    const emergency = /\bemergency\b/.test(hay)
    if (parentish && /\b(e mail|email)\b/.test(hay)) return 'parent_guardian_email'
    if (parentish && /\b(phone|mobile|cell|tel)\b/.test(hay)) return 'parent_guardian_phone'
    if (parentish && /\b(address|street|city)\b/.test(hay)) return null
    if (parentish && hay.length <= 60) return 'parent_guardian_name'
    if (emergency && /\b(phone|mobile|cell|tel)\b/.test(hay)) return 'emergency_contact_phone'
    if (emergency && hay.length <= 60) return 'emergency_contact_name'

    if (/\b(first name|given name|forename|fname)\b/.test(hay) && hay.length <= 48) {
      return 'given_name'
    }
    if (/\b(last name|family name|surname|lname)\b/.test(hay) && hay.length <= 48) {
      return 'family_name'
    }
    if (/\b(e mail|email)\b/.test(hay) && hay.length <= 48) return 'email'
    if (/\b(phone|mobile|cell|telephone|contact number)\b/.test(hay) && hay.length <= 48) {
      return 'phone'
    }
    if (/\b(date of birth|birth date|birthday|dob)\b/.test(hay) && hay.length <= 48) {
      return 'date_of_birth'
    }
    if (/\b(sex|gender)\b/.test(hay) && hay.length <= 32) return 'sex'
    if (/\b(address line 2|address 2|apt|apartment|suite|unit)\b/.test(hay) && hay.length <= 48) {
      return 'address_line2'
    }
    if (/\b(city|town)\b/.test(hay) && hay.length <= 32 && !/\b(university|college|school)\b/.test(hay)) {
      return 'address_city'
    }
    if (/\b(state|province)\b/.test(hay) && hay.length <= 32) return 'address_state'
    if (/\b(zip|postal|postcode|post code)\b/.test(hay) && hay.length <= 40) {
      return 'address_postal_code'
    }
    if (/\bcountry\b/.test(hay) && hay.length <= 32) return 'address_country'
    if (
      hay.length <= 48 &&
      (/\b(street address|address line 1|home address|mailing address|street)\b/.test(hay) ||
        (/\baddress\b/.test(hay) && !/\b(e mail|email|ip)\b/.test(hay)))
    ) {
      return /\b(street|line 1|address line)\b/.test(hay) ? 'address_line1' : 'address'
    }
    if (
      hay.length <= 56 &&
      /\b(school|university|college|institution)\b/.test(hay) &&
      !/\b(why|describe|essay)\b/.test(hay)
    ) {
      return 'school'
    }
    if (
      /\bmajor time\b|\bmajor commitments?\b|\bmajor events?\b/.test(hay) === false &&
      hay.length <= 48 &&
      (/\b(academic major|intended major|college major|field of study|your major)\b/.test(hay) ||
        /^(what is your |your |please (enter|provide) your )?(academic )?major$/.test(hay) ||
        hay === 'major')
    ) {
      return 'major'
    }
    if (/\b(grade|year in school|class year)\b/.test(hay) && hay.length <= 40) return 'grade'
    if (/\blinkedin\b/.test(hay) && hay.length <= 48) return 'linkedin'
    if (/\b(website|portfolio url|personal site)\b/.test(hay) && hay.length <= 48) return 'website'
    if (/\b(company|organization|organisation|employer)\b/.test(hay) && hay.length <= 48) {
      return 'organization'
    }
    if (
      /\b(personal statement|statement of purpose)\b/.test(hay) ||
      /^(please )?(tell us|describe|write)( a little)? about yourself$/.test(hay)
    ) {
      return 'personal_statement'
    }
    if (
      hay.length <= 56 &&
      (/\b(full name|legal name|your name|applicant name|student name|purchaser name)\b/.test(
        hay,
      ) ||
        hay === 'name' ||
        /^(what is your |your )?name$/.test(hay) ||
        (/^[a-z]+ name$/.test(hay) &&
          !/\b(school|file|user|company|organization|team|event|program|form|field)\b/.test(
            hay,
          ))) &&
      !/\b(school|file|user name|username|company|organization|team|event|program)\b/.test(hay)
    ) {
      return 'full_name'
    }
    if (looksLikeEmail(cleanText(obs.value)) && hay.length < 24) return 'email'
    return null
  }

  function valueFitsSlot(slot, value) {
    const text = cleanText(value)
    if (!text || isSlotJunkValue(text)) return false
    if (slot === 'email' || slot === 'parent_guardian_email') return looksLikeEmail(text)
    if (slot === 'phone' || slot === 'parent_guardian_phone' || slot === 'emergency_contact_phone') {
      return looksLikePhone(text)
    }
    if (slot === 'given_name') {
      return (
        wordCount(text) <= 3 &&
        text.length <= 40 &&
        !looksLikeSentence(text) &&
        !NOT_A_NAME.test(text) &&
        /\p{L}/u.test(text)
      )
    }
    if (slot === 'family_name') {
      return wordCount(text) <= 4 && text.length <= 60 && !looksLikeSentence(text) && !NOT_A_NAME.test(text)
    }
    if (slot === 'full_name') {
      // "Song" alone is a surname, not a full name — leave blank until we have first+last.
      return (
        wordCount(text) >= 2 &&
        wordCount(text) <= 6 &&
        text.length <= 80 &&
        !looksLikeEmail(text) &&
        !/[.!?]/.test(text) &&
        !NOT_A_NAME.test(text)
      )
    }
    if (slot === 'parent_guardian_name' || slot === 'emergency_contact_name') {
      return (
        wordCount(text) <= 6 &&
        text.length <= 80 &&
        !looksLikeEmail(text) &&
        !/[.!?]/.test(text) &&
        !NOT_A_NAME.test(text)
      )
    }
    if (slot === 'major') return text.length <= 60 && wordCount(text) <= 6 && !looksLikeSentence(text)
    if (slot === 'school' || slot === 'organization' || slot === 'grade') {
      return text.length <= 80 && !looksLikeSentence(text)
    }
    if (slot === 'personal_statement') return text.length >= 2
    return text.length <= 200
  }

  function splitName(full) {
    const parts = cleanText(full).split(/\s+/).filter(Boolean)
    if (parts.length === 0) return { given: '', family: '' }
    if (parts.length === 1) return { given: parts[0], family: '' }
    return { given: parts[0], family: parts.slice(1).join(' ') }
  }

  function composeAddress(slots) {
    const line = [slots.address_line1?.value, slots.address_line2?.value]
      .filter(Boolean)
      .join(', ')
    const cityLine = [
      slots.address_city?.value,
      slots.address_state?.value,
      slots.address_postal_code?.value,
    ]
      .filter(Boolean)
      .join(', ')
    return [line, cityLine, slots.address_country?.value].filter(Boolean).join(', ')
  }

  function setSlot(profile, key, value, meta) {
    const next = cleanText(value)
    if (!valueFitsSlot(key, next)) return
    const prev = profile.slots[key]
    if (prev?.corrected && !meta.corrected) return
    if (prev && prev.value === next) {
      // Keep the earliest real save time (prefer Neopply's stamp over Padder sync time).
      if (!prev.corrected) {
        const prior = Number(prev.updatedAt) || 0
        const incoming = Number(meta.updatedAt) || 0
        if (incoming > 0 && prior > 0) prev.updatedAt = Math.min(prior, incoming)
        else if (incoming > 0 && !prior) prev.updatedAt = incoming
      }
      if (meta.source === 'neopply' && !prev.corrected) prev.source = 'neopply'
      return
    }
    // A correction replaces a bad autofill. Otherwise keep a Neopply value.
    if (prev?.source === 'neopply' && meta.source !== 'neopply' && !meta.derived && !meta.corrected) {
      return
    }
    const incomingAt = Number(meta.updatedAt) || 0
    const priorAt = Number(prev?.updatedAt) || 0
    profile.slots[key] = {
      value: next,
      label: SLOT_LABELS[key] || key,
      question: meta.question || prev?.question || '',
      source: meta.corrected ? 'fill' : meta.source || 'fill',
      hostname: meta.hostname || '',
      derived: Boolean(meta.derived),
      corrected: Boolean(meta.corrected || prev?.corrected),
      // Prefer a real Neopply stamp; never invent "now" for Neopply-sourced facts.
      updatedAt:
        incomingAt > 0
          ? incomingAt
          : priorAt || (meta.source === 'neopply' ? 0 : Date.now()),
    }
  }

  function answerKind(obs) {
    if (obs.kind === 'checkbox' || obs.kind === 'choice' || obs.kind === 'text') return obs.kind
    if (Array.isArray(obs.options) && obs.options.length > 0) {
      return obs.kind === 'choice' ? 'choice' : 'checkbox'
    }
    return 'text'
  }

  function rememberOne(profile, obs, now, forgotten, touchForgotten) {
    const label = cleanText(obs.label || obs.question || SLOT_LABELS[obs.slot] || '')
    const rawValue = cleanText(
      obs.value || (Array.isArray(obs.selected) ? obs.selected.join(', ') : ''),
    )
    const options = Array.isArray(obs.options)
      ? obs.options.map((item) => cleanText(item)).filter(Boolean).slice(0, 40)
      : []
    const selected = Array.isArray(obs.selected)
      ? obs.selected.map((item) => cleanText(item)).filter(Boolean).slice(0, 40)
      : []
    const value = resolveAnswerText(rawValue, options, selected)
    if (!value || isJunkValue(value)) return
    const kind = answerKind(obs)
    const slot = kind === 'text' ? obs.slot || classifySlot({ ...obs, value, label }) : null
    const source = obs.source === 'neopply' ? 'neopply' : obs.source || 'fill'
    const stamped = Number(obs.updatedAt)
    const hasNeopplyStamp = Number.isFinite(stamped) && stamped > 0
    const meta = {
      source,
      hostname: obs.hostname || '',
      question: label,
      // Neopply without a real stamp must not become "saved today" on every sync.
      updatedAt: hasNeopplyStamp ? stamped : source === 'neopply' ? 0 : now,
      derived: false,
      corrected: obs.corrected === true,
    }

    // Never store chrome "Other:" rows or values that just echo the question.
    if (isJunkLabel(label)) return
    if (normalizeLabel(label) === normalizeLabel(value)) return
    if (/\?$/.test(value) && value.length >= 24) return
    // Email threads, form chrome, course catalog rows, OTP prompts — not reusable Q&A.
    if (!isSavableQuestionLabel(label)) return
    // "All venues" / "Any" style filter defaults.
    if (looksLikeFilterDefaultValue(value)) return
    // Maps chips, waiver checkboxes ("on"), UI scraps ("Shared0 files" / "but").
    if (looksLikeNonsensePair(label, value)) return
    // Mail clients: keep real email-address fields, not compose bodies.
    if (
      isEmailHostname(obs.hostname) &&
      slot !== 'email' &&
      slot !== 'parent_guardian_email' &&
      !looksLikeEmail(value)
    ) {
      return
    }
    // Bare option indexes with no option text left to resolve.
    if (
      /^\d{1,3}$/.test(value) &&
      kind !== 'text' &&
      options.length === 0 &&
      !questionWantsNumber(label)
    ) {
      return
    }

    const answerId = normalizeLabel(label)
    // Deleted details stay deleted. Same value must not come back from harvest,
    // Neopply, or autofill — only an explicit user correction with a real change.
    if (
      slot &&
      valueFitsSlot(slot, value) &&
      !canReviveForgotten(forgotten, 'slot', slot, value, meta.corrected)
    ) {
      return
    }
    if (!canReviveForgotten(forgotten, 'answer', answerId, value, meta.corrected)) return
    if (meta.corrected && forgotten && touchForgotten) {
      if (slot && isForgottenFact(forgotten, 'slot', slot)) {
        clearForgottenFact(forgotten, 'slot', slot)
        touchForgotten()
      }
      if (answerId && isForgottenFact(forgotten, 'answer', answerId)) {
        clearForgottenFact(forgotten, 'answer', answerId)
        touchForgotten()
      }
    }

    if (slot && valueFitsSlot(slot, value)) {
      setSlot(profile, slot, value, meta)
      if (slot === 'full_name') {
        const parts = splitName(value)
        const refreshDerived = (key, next) => {
          const current = profile.slots[key]
          if (current && current.derived === false) return
          if (next) setSlot(profile, key, next, { ...meta, derived: true })
          else if (current?.derived) delete profile.slots[key]
        }
        refreshDerived('given_name', parts.given)
        refreshDerived('family_name', parts.family)
      }
      if (
        (slot === 'given_name' || slot === 'family_name') &&
        (!profile.slots.full_name || profile.slots.full_name.derived)
      ) {
        const given = profile.slots.given_name?.derived === false ? profile.slots.given_name.value : profile.slots.given_name?.value || ''
        const family =
          profile.slots.family_name?.derived === false
            ? profile.slots.family_name.value
            : profile.slots.family_name?.value || ''
        const composed = [given, family].filter(Boolean).join(' ')
        if (composed) setSlot(profile, 'full_name', composed, { ...meta, derived: true })
      }
      if (slot === 'address' && !profile.slots.address_line1) {
        setSlot(profile, 'address_line1', value, { ...meta, derived: true })
      }
      if (String(slot).startsWith('address_')) {
        const composed = composeAddress(profile.slots)
        if (composed) setSlot(profile, 'address', composed, { ...meta, derived: true })
      }
    }

    if (!label || isJunkLabel(label)) return
    const id = normalizeLabel(label)
    if (!id) return
    const existing = profile.answers.findIndex((row) => row.id === id)
    if (existing >= 0 && profile.answers[existing]?.corrected && !meta.corrected) return
    const prevAnswer = existing >= 0 ? profile.answers[existing] : null
    const prior = Number(prevAnswer?.updatedAt) || 0
    const incoming = Number(meta.updatedAt) || 0
    let updatedAt = incoming
    if (prevAnswer && cleanText(prevAnswer.value || prevAnswer.answer) === value && !meta.corrected) {
      // Same fact again: keep earliest real stamp (Neopply save time wins over sync-now).
      if (prior > 0 && incoming > 0) updatedAt = Math.min(prior, incoming)
      else if (prior > 0) updatedAt = prior
      else if (incoming > 0) updatedAt = incoming
      else updatedAt = source === 'neopply' ? 0 : prior || now
    } else if (!updatedAt) {
      // Neopply without its own stamp must not become "saved today" on Padder sync.
      updatedAt = source === 'neopply' ? prior || 0 : prior || now
    }
    const resolvedSelected =
      selected.length > 0
        ? selected.map((item) => resolveAnswerText(item, options, selected)).filter(Boolean)
        : value
          ? [value]
          : []
    const row = {
      id,
      label: label.slice(0, 220),
      question: label.slice(0, 220),
      value,
      answer: value,
      kind,
      options,
      selected: resolvedSelected.slice(0, 40),
      slot: slot && valueFitsSlot(slot, value) ? slot : null,
      source: kind === 'text' && obs.fieldKey ? (source === 'neopply' ? 'neopply' : 'doc') : source,
      hostname: meta.hostname,
      fieldKey: typeof obs.fieldKey === 'string' ? obs.fieldKey : '',
      documentId: typeof obs.documentId === 'string' ? obs.documentId : '',
      corrected: Boolean(meta.corrected),
      updatedAt,
    }
    if (existing >= 0) profile.answers.splice(existing, 1)
    profile.answers.unshift(row)
    if (profile.answers.length > MAX_ANSWERS) profile.answers.length = MAX_ANSWERS
  }

  function sanitizeProfile(profile) {
    const slots = { ...(profile.slots || {}) }
    const answers = Array.isArray(profile.answers) ? profile.answers : []

    // Repair the earlier bug that stored a full name as a last name, then
    // prefixed an unrelated first-name value onto it.
    const given = slots.given_name?.value || ''
    const family = slots.family_name?.value || ''
    const full = slots.full_name?.value || ''
    if (
      family &&
      wordCount(family) >= 2 &&
      given &&
      full === `${given} ${family}` &&
      !family.toLowerCase().includes(given.toLowerCase())
    ) {
      slots.full_name = {
        ...(slots.full_name || {}),
        value: family,
        label: 'Name',
        derived: false,
      }
      delete slots.given_name
      delete slots.family_name
    }

    for (const [key, row] of Object.entries(slots)) {
      if (!row || typeof row.value !== 'string' || !valueFitsSlot(key, row.value)) {
        delete slots[key]
        continue
      }
      if (
        (key === 'full_name' || key === 'given_name' || key === 'family_name') &&
        NOT_A_NAME.test(row.value.trim())
      ) {
        delete slots[key]
        continue
      }
      if (key === 'major' && looksLikeSentence(row.value)) delete slots[key]
      if (key === 'personal_statement') {
        const match = answers.find((answer) => answer && answer.value === row.value)
        const question = normalizeLabel(match?.label || row.question || '')
        const looksPersonal =
          /\b(personal statement|statement of purpose|about yourself)\b/.test(question)
        if (!looksPersonal && row.source !== 'neopply') delete slots[key]
      }
    }

    const keptAnswers = []
    for (const row of answers) {
      if (!row || !row.label || !(row.value || row.answer)) continue
      if (isJunkLabel(row.label) || isJunkLabel(row.question || '')) continue
      if (!isSavableQuestionLabel(row.label) && !isSavableQuestionLabel(row.question || '')) {
        continue
      }
      const options = Array.isArray(row.options)
        ? row.options.map((item) => cleanText(item)).filter(Boolean).slice(0, 40)
        : []
      const selected = Array.isArray(row.selected)
        ? row.selected.map((item) => cleanText(item)).filter(Boolean).slice(0, 40)
        : []
      const rawValue = String(row.value || row.answer).trim()
      const value = resolveAnswerText(rawValue, options, selected)
      if (!value || isJunkValue(value)) continue
      if (looksLikeFilterDefaultValue(value)) continue
      if (looksLikeNonsensePair(row.label || row.question || '', value)) continue
      if (normalizeLabel(row.label) === normalizeLabel(value)) continue
      if (/\?$/.test(value) && value.length >= 24) continue
      if (
        /^\d{1,3}$/.test(value) &&
        row.kind &&
        row.kind !== 'text' &&
        options.length === 0 &&
        !questionWantsNumber(row.label || row.question || '')
      ) {
        continue
      }
      const nameSlot = classifySlot({ label: row.label || row.question || '', value })
      if (
        (nameSlot === 'full_name' || nameSlot === 'given_name' || nameSlot === 'family_name') &&
        NOT_A_NAME.test(value)
      ) {
        continue
      }
      const resolvedSelected =
        selected.length > 0
          ? selected.map((item) => resolveAnswerText(item, options, selected)).filter(Boolean)
          : [value]
      keptAnswers.push({
        ...row,
        value,
        answer: value,
        options,
        selected: resolvedSelected.slice(0, 40),
      })
    }

    return {
      version: 2,
      slots,
      answers: keptAnswers,
    }
  }

  function clearHistoryRange(profile, from, to) {
    const start = Number(from)
    const end = Number(to)
    if (!Number.isFinite(start) || !Number.isFinite(end)) return profile
    const inRange = (at) => {
      const t = Number(at)
      return Number.isFinite(t) && t >= start && t < end
    }
    for (const [key, row] of Object.entries(profile.slots || {})) {
      if (inRange(row?.updatedAt)) delete profile.slots[key]
    }
    profile.answers = (profile.answers || []).filter((row) => !inRange(row?.updatedAt))
    if (!profile.slots.full_name) {
      if (profile.slots.given_name?.derived) delete profile.slots.given_name
      if (profile.slots.family_name?.derived) delete profile.slots.family_name
    }
    return profile
  }

  async function isTrackingEnabled() {
    const data = await chrome.storage.local.get(TRACK_KEY)
    return data[TRACK_KEY] !== false
  }

  async function setTrackingEnabled(enabled) {
    await chrome.storage.local.set({ [TRACK_KEY]: Boolean(enabled) })
    return Boolean(enabled)
  }

  function emptyForgotten() {
    return { slots: [], answers: [], slotValues: {}, answerValues: {} }
  }

  function normForgottenValue(value) {
    return String(value || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
      .slice(0, MAX_VALUE)
  }

  /** True when the new value is more than whitespace/casing vs what the user deleted. */
  function isNoticeableForgottenChange(previous, next) {
    const a = normForgottenValue(previous)
    const b = normForgottenValue(next)
    if (a === b) return false
    if (!a || !b) return a !== b
    return true
  }

  function normalizeForgotten(raw) {
    const slots = Array.isArray(raw?.slots)
      ? raw.slots.map((item) => String(item || '').trim()).filter(Boolean)
      : []
    const answers = Array.isArray(raw?.answers)
      ? raw.answers.map((item) => String(item || '').trim()).filter(Boolean)
      : []
    const slotValues =
      raw?.slotValues && typeof raw.slotValues === 'object' && !Array.isArray(raw.slotValues)
        ? { ...raw.slotValues }
        : {}
    const answerValues =
      raw?.answerValues && typeof raw.answerValues === 'object' && !Array.isArray(raw.answerValues)
        ? { ...raw.answerValues }
        : {}
    const slotKeys = [...new Set(slots)].slice(-MAX_FORGOTTEN)
    const answerKeys = [...new Set(answers)].slice(-MAX_FORGOTTEN)
    const nextSlotValues = {}
    for (const key of slotKeys) {
      if (slotValues[key] != null) nextSlotValues[key] = normForgottenValue(slotValues[key])
    }
    const nextAnswerValues = {}
    for (const key of answerKeys) {
      if (answerValues[key] != null) nextAnswerValues[key] = normForgottenValue(answerValues[key])
    }
    return {
      slots: slotKeys,
      answers: answerKeys,
      slotValues: nextSlotValues,
      answerValues: nextAnswerValues,
    }
  }

  async function readForgotten() {
    const data = await chrome.storage.local.get(FORGOTTEN_KEY)
    return normalizeForgotten(data[FORGOTTEN_KEY])
  }

  async function writeForgotten(forgotten) {
    const next = normalizeForgotten(forgotten)
    await chrome.storage.local.set({ [FORGOTTEN_KEY]: next })
    return next
  }

  function forgottenHas(list, key) {
    return Boolean(key) && Array.isArray(list) && list.includes(key)
  }

  function rememberForgottenKey(list, key) {
    if (!key) return list
    if (list.includes(key)) return list
    const next = list.concat(key)
    return next.length > MAX_FORGOTTEN ? next.slice(-MAX_FORGOTTEN) : next
  }

  function forgetForgottenKey(list, key) {
    if (!key || !list.includes(key)) return list
    return list.filter((item) => item !== key)
  }

  function rememberForgottenFact(forgotten, kind, key, value) {
    if (!forgotten || !key) return forgotten
    if (kind === 'slot') {
      forgotten.slots = rememberForgottenKey(forgotten.slots, key)
      forgotten.slotValues = forgotten.slotValues || {}
      forgotten.slotValues[key] = normForgottenValue(value)
    } else {
      forgotten.answers = rememberForgottenKey(forgotten.answers, key)
      forgotten.answerValues = forgotten.answerValues || {}
      forgotten.answerValues[key] = normForgottenValue(value)
    }
    return forgotten
  }

  function clearForgottenFact(forgotten, kind, key) {
    if (!forgotten || !key) return forgotten
    if (kind === 'slot') {
      forgotten.slots = forgetForgottenKey(forgotten.slots, key)
      if (forgotten.slotValues) delete forgotten.slotValues[key]
    } else {
      forgotten.answers = forgetForgottenKey(forgotten.answers, key)
      if (forgotten.answerValues) delete forgotten.answerValues[key]
    }
    return forgotten
  }

  function isForgottenFact(forgotten, kind, key) {
    if (!forgotten || !key) return false
    if (kind === 'slot') return forgottenHas(forgotten.slots, key)
    return forgottenHas(forgotten.answers, key)
  }

  /**
   * Deleted facts stay deleted unless the user explicitly corrects with a
   * different value. Passive harvest / Neopply / untouched autofill cannot revive them.
   */
  function canReviveForgotten(forgotten, kind, key, value, corrected) {
    if (!isForgottenFact(forgotten, kind, key)) return true
    if (!corrected) return false
    const prev =
      kind === 'slot' ? forgotten.slotValues?.[key] : forgotten.answerValues?.[key]
    // Legacy tombstones (no stored value): still require an explicit correction.
    if (prev == null || prev === '') return true
    return isNoticeableForgottenChange(prev, value)
  }

  async function readProfile() {
    const data = await chrome.storage.local.get(PROFILE_KEY)
    const raw = data[PROFILE_KEY]
    if (!raw || typeof raw !== 'object') return emptyProfile()
    const cleaned = sanitizeProfile({
      version: 2,
      slots: raw.slots && typeof raw.slots === 'object' ? raw.slots : {},
      answers: Array.isArray(raw.answers) ? raw.answers : [],
    })
    if (
      JSON.stringify(cleaned.slots) !== JSON.stringify(raw.slots || {}) ||
      JSON.stringify(cleaned.answers) !== JSON.stringify(raw.answers || [])
    ) {
      await chrome.storage.local.set({ [PROFILE_KEY]: cleaned })
    }
    return cleaned
  }

  async function writeProfile(profile) {
    const cleaned = sanitizeProfile(profile)
    await chrome.storage.local.set({ [PROFILE_KEY]: cleaned })
    return cleaned
  }

  let queue = Promise.resolve()
  function enqueue(fn) {
    const run = queue.then(fn, fn)
    queue = run.catch(() => {})
    return run
  }

  function rememberObservations(observations, options) {
    return enqueue(async () => {
      const list = Array.isArray(observations) ? observations : []
      if (list.length === 0) return readProfile()
      const trackingOn = await isTrackingEnabled()
      const usable = trackingOn || options?.force
        ? list
        : list.filter((obs) => obs && obs.corrected === true)
      if (usable.length === 0) return readProfile()
      const profile = await readProfile()
      const forgotten = await readForgotten()
      const now = Date.now()
      let forgottenDirty = false
      const touchForgotten = () => {
        forgottenDirty = true
      }
      for (const obs of usable) {
        if (!obs || typeof obs !== 'object') continue
        rememberOne(profile, obs, now, forgotten, touchForgotten)
      }
      if (forgottenDirty) await writeForgotten(forgotten)
      return writeProfile(profile)
    })
  }

  function forgetFact(kind, key) {
    return enqueue(async () => {
      const profile = await readProfile()
      const forgotten = await readForgotten()
      if (kind === 'slot' && key) {
        const prev = profile.slots[key]
        delete profile.slots[key]
        rememberForgottenFact(forgotten, 'slot', key, prev?.value || '')
        if (key === 'full_name') {
          if (profile.slots.given_name?.derived) {
            rememberForgottenFact(
              forgotten,
              'slot',
              'given_name',
              profile.slots.given_name?.value || '',
            )
            delete profile.slots.given_name
          }
          if (profile.slots.family_name?.derived) {
            rememberForgottenFact(
              forgotten,
              'slot',
              'family_name',
              profile.slots.family_name?.value || '',
            )
            delete profile.slots.family_name
          }
        }
        const slotLabel = normalizeLabel(
          prev?.question || prev?.label || SLOT_LABELS[key] || key,
        )
        profile.answers = profile.answers.filter((row) => {
          if (!row) return false
          const sameSlot = row.slot === key && prev && row.value === prev.value
          const sameValueLabel =
            Boolean(prev) &&
            row.value === prev.value &&
            normalizeLabel(row.label || row.question || '') === slotLabel
          if (sameSlot || sameValueLabel) {
            if (row.id) rememberForgottenFact(forgotten, 'answer', row.id, row.value || row.answer || '')
            return false
          }
          return true
        })
      }
      if (kind === 'answer' && key) {
        const removed = profile.answers.filter((row) => row && row.id === key)
        profile.answers = profile.answers.filter((row) => row?.id !== key)
        const removedValue = removed[0]?.value || removed[0]?.answer || ''
        rememberForgottenFact(forgotten, 'answer', key, removedValue)
        for (const row of removed) {
          const slotKey = typeof row.slot === 'string' ? row.slot : ''
          if (!slotKey) continue
          const slotRow = profile.slots[slotKey]
          if (slotRow && slotRow.value === row.value) {
            delete profile.slots[slotKey]
            rememberForgottenFact(forgotten, 'slot', slotKey, slotRow.value || '')
            if (slotKey === 'full_name') {
              if (profile.slots.given_name?.derived) {
                rememberForgottenFact(
                  forgotten,
                  'slot',
                  'given_name',
                  profile.slots.given_name?.value || '',
                )
                delete profile.slots.given_name
              }
              if (profile.slots.family_name?.derived) {
                rememberForgottenFact(
                  forgotten,
                  'slot',
                  'family_name',
                  profile.slots.family_name?.value || '',
                )
                delete profile.slots.family_name
              }
            }
          }
        }
      }
      await writeForgotten(forgotten)
      return writeProfile(profile)
    })
  }

  function forgetAnswerLabel(label) {
    const id = normalizeLabel(label)
    if (!id) return readProfile()
    return forgetFact('answer', id)
  }

  /** Tombstone labels (e.g. form-doc drafts) so cleared Saved details stay cleared. */
  function forgetAnswerLabels(labels, valuesByLabel) {
    return enqueue(async () => {
      const list = Array.isArray(labels) ? labels : []
      if (list.length === 0) return readProfile()
      const forgotten = await readForgotten()
      const valueMap =
        valuesByLabel && typeof valuesByLabel === 'object' && !Array.isArray(valuesByLabel)
          ? valuesByLabel
          : {}
      for (const label of list) {
        const id = normalizeLabel(label)
        if (!id) continue
        rememberForgottenFact(forgotten, 'answer', id, valueMap[label] || valueMap[id] || '')
      }
      await writeForgotten(forgotten)
      return readProfile()
    })
  }

  function clearProfile() {
    return enqueue(async () => {
      const profile = await readProfile()
      const forgotten = await readForgotten()
      for (const [key, row] of Object.entries(profile.slots || {})) {
        rememberForgottenFact(forgotten, 'slot', key, row?.value || '')
      }
      for (const row of profile.answers || []) {
        if (row?.id) {
          rememberForgottenFact(forgotten, 'answer', row.id, row.value || row.answer || '')
        }
      }
      await writeForgotten(forgotten)
      return writeProfile(emptyProfile())
    })
  }

  function clearHistory(from, to) {
    return enqueue(async () => {
      const profile = await readProfile()
      const forgotten = await readForgotten()
      const start = Number(from)
      const end = Number(to)
      const inRange = (at) => {
        const t = Number(at)
        return Number.isFinite(t) && Number.isFinite(start) && Number.isFinite(end) && t >= start && t < end
      }
      for (const [key, row] of Object.entries(profile.slots || {})) {
        if (inRange(row?.updatedAt)) {
          rememberForgottenFact(forgotten, 'slot', key, row?.value || '')
        }
      }
      for (const row of profile.answers || []) {
        if (inRange(row?.updatedAt) && row?.id) {
          rememberForgottenFact(forgotten, 'answer', row.id, row.value || row.answer || '')
        }
      }
      await writeForgotten(forgotten)
      return writeProfile(clearHistoryRange(profile, from, to))
    })
  }

  function slotValue(profile, key) {
    return profile?.slots?.[key]?.value?.trim() || ''
  }

  function valueForSlot(profile, slot) {
    if (slot === 'full_name') {
      return (
        slotValue(profile, 'full_name') ||
        [slotValue(profile, 'given_name'), slotValue(profile, 'family_name')].filter(Boolean).join(' ')
      )
    }
    if (slot === 'given_name') {
      return slotValue(profile, 'given_name') || slotValue(profile, 'full_name').split(/\s+/)[0] || ''
    }
    if (slot === 'family_name') {
      const stored = slotValue(profile, 'family_name')
      if (stored) return stored
      const parts = slotValue(profile, 'full_name').split(/\s+/).filter(Boolean)
      return parts.length > 1 ? parts.slice(1).join(' ') : ''
    }
    if (slot === 'address') {
      return (
        slotValue(profile, 'address') ||
        [
          slotValue(profile, 'address_line1'),
          slotValue(profile, 'address_city'),
          slotValue(profile, 'address_state'),
          slotValue(profile, 'address_postal_code'),
        ]
          .filter(Boolean)
          .join(', ')
      )
    }
    return slotValue(profile, slot)
  }

  const STOP_WORDS = new Set([
    'a', 'an', 'the', 'your', 'you', 'yours', 'my', 'our', 'me', 'we', 'us', 'i',
    'is', 'are', 'was', 'were', 'be', 'been', 'am', 'do', 'does', 'did', 'have',
    'has', 'had', 'please', 'kindly', 'briefly', 'just', 'what', 'whats', 'who',
    'whos', 'where', 'when', 'why', 'how', 'which', 'of', 'to', 'for', 'and', 'or',
    'in', 'on', 'at', 'by', 'with', 'from', 'about', 'into', 'onto', 'tell',
    'describe', 'explain', 'share', 'enter', 'provide', 'list', 'write', 'give',
    'this', 'that', 'these', 'those', 'it', 'its', 'if', 'so', 'than', 'then',
    'also', 'any', 'some', 'can', 'will', 'would', 'could', 'should', 'may',
    'might', 'there', 'their', 'them', 'they', 'he', 'she', 'his', 'her',
  ])

  const MODIFIERS = new Set([
    'full', 'legal', 'complete', 'current', 'primary', 'main', 'ever', 'before',
    'previously', 'optional', 'currently', 'number', 'address', 'info',
    'information', 'details',
  ])

  function normalizeQuestionText(text) {
    return String(text || '')
      .replace(/<[^>]+>/g, ' ')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[’']/g, '')
      .replace(/\bwhats\b/g, 'what is')
      .replace(/[^\w\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  function levenshtein(a, b) {
    if (a === b) return 0
    if (!a.length) return b.length
    if (!b.length) return a.length
    const row = new Array(b.length + 1)
    for (let j = 0; j <= b.length; j++) row[j] = j
    for (let i = 1; i <= a.length; i++) {
      let prev = i - 1
      row[0] = i
      for (let j = 1; j <= b.length; j++) {
        const tmp = row[j]
        const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + cost)
        prev = tmp
      }
    }
    return row[b.length]
  }

  function tokenClose(a, b) {
    if (a === b) return true
    if (a.length < 5 || b.length < 5) return false
    if (Math.abs(a.length - b.length) > 1) return false
    return levenshtein(a, b) <= 1
  }

  function contentTokens(text) {
    return normalizeQuestionText(text)
      .split(' ')
      .filter((word) => word && !STOP_WORDS.has(word))
  }

  function tokensAlign(left, right) {
    if (left.length === 0 || right.length === 0) return false
    const used = new Set()
    let extras = 0
    for (const token of left) {
      let found = -1
      for (let i = 0; i < right.length; i++) {
        if (used.has(i)) continue
        const other = right[i] || ''
        if (token === other || tokenClose(token, other)) {
          found = i
          break
        }
      }
      if (found >= 0) {
        used.add(found)
        continue
      }
      if (MODIFIERS.has(token)) extras += 1
      else return false
    }
    for (let i = 0; i < right.length; i++) {
      if (used.has(i)) continue
      if (!MODIFIERS.has(right[i] || '')) return false
      extras += 1
    }
    if (extras > 2 || used.size === 0) return false
    return true
  }

  const COUNT_FRAME = new Set(['many', 'much', 'number', 'numbers', 'count', 'quantity', 'total'])
  const COUNT_FILLER = new Set([
    'want', 'wanted', 'need', 'needs', 'like', 'likes', 'prefer', 'prefers', 'looking', 'seeking',
  ])

  function isCountQuestion(text) {
    return /\bhow many\b|\bhow much\b|\bnumber of\b|\bquantity of\b/.test(text)
  }

  function countSubjects(text) {
    return contentTokens(text).filter((word) => !COUNT_FRAME.has(word) && !COUNT_FILLER.has(word))
  }

  function questionsAreClose(left, right) {
    const a = normalizeQuestionText(left)
    const b = normalizeQuestionText(right)
    if (a.length < 2 || b.length < 2) return false
    if (a === b) return true
    const leftCount = isCountQuestion(a)
    const rightCount = isCountQuestion(b)
    if (leftCount || rightCount) {
      if (!leftCount || !rightCount) return false
      const leftSubject = countSubjects(a)
      const rightSubject = countSubjects(b)
      if (leftSubject.length === 0 || rightSubject.length === 0) return false
      return tokensAlign(leftSubject, rightSubject)
    }
    return tokensAlign(contentTokens(a), contentTokens(b))
  }

  function valueIsBareNumber(value) {
    const text = cleanText(value)
    return /^\d[\d\s().+-]*$/.test(text) && /\d/.test(text) && !/[a-z]/i.test(text)
  }

  function questionWantsNumber(label) {
    const hay = normalizeQuestionText(label)
    return /\b(phone|mobile|cell|telephone|tel|zip|postal|postcode|year|grade|age|dob|birth|birthday|number|how many|quantity|count|extension|ssn|id|score|points?|gpa|percent|digit|code|value|amount)\b/.test(
      hay,
    )
  }

  function looksLikeShortStructuredField(label) {
    const hay = normalizeQuestionText(label)
    if (!hay) return false
    if (
      /\b(suid|student id|employee id|badge id|ssn|dob|zip|postal|phone|email|payee|purchaser|amount)\b/.test(
        hay,
      )
    ) {
      return true
    }
    if (looksLikeOpenResponse(label)) return false
    return (
      hay.length <= 72 &&
      /\b(name|id|uid|number|code|title|major|school|address|city|state|country|role)\b/.test(hay) &&
      !/\b(essay|describe|tell us|why|write|about yourself|roommate|personal statement)\b/.test(hay)
    )
  }

  function looksLikeOpenResponse(label) {
    const hay = normalizeQuestionText(label)
    // Identity / ID logistics stay short even when the help text is long.
    if (
      /\b(suid|student id|employee id|ssn|payee|purchaser name|email|phone|zip|postal)\b/.test(hay)
    ) {
      return false
    }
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

  function minUsableLength(label) {
    const hay = normalizeQuestionText(label)
    if (
      hay.length >= 80 ||
      /\b(write a|note to|personal statement|essay|describe yourself|why do you want|get to know)\b/.test(hay)
    ) {
      return 40
    }
    if (
      looksLikeOpenResponse(label) ||
      /\btop \d|list \d|three things|things your roommates|might like to know\b/.test(hay)
    ) {
      return 12
    }
    return 2
  }

  function maxUsableLength(label) {
    if (looksLikeOpenResponse(label)) return MAX_VALUE
    const hay = normalizeQuestionText(label)
    if (looksLikeShortStructuredField(label)) {
      if (/\b(suid|student id|employee id|ssn|zip|postal|phone|email|id|uid)\b/.test(hay)) return 96
      if (/\bname\b/.test(hay)) return 100
      return 140
    }
    // Ambiguous short prompts — still refuse pasted essays.
    if (hay.length <= 72) return 280
    return MAX_VALUE
  }

  function looksLikeWeakOpenAnswer(value) {
    const text = cleanText(value)
    if (!text) return true
    if (text.length < 40) return true
    if ((text.match(/!/g) || []).length >= 3) return true
    if (/!{2,}|\?{2,}/.test(text) && text.length < 100) return true
    const letters = (text.match(/[a-zA-Z\u00c0-\u024f]/g) || []).length
    if (letters < 24) return true
    return false
  }

  function wantsFullPersonName(label) {
    const hay = normalizeQuestionText(label)
    // "First name" / "Last name" match /^[a-z]+ name$/ — those are split boxes,
    // not full-name prompts. A one-word "Hayoon" must still be usable there.
    if (
      /\b(first|given|fore|middle|last|family|sur|maiden)\s*names?\b/.test(hay) ||
      /\b(fname|lname|forename|surname)\b/.test(hay)
    ) {
      return false
    }
    return (
      /\b(full name|legal name|first and last|purchaser name|student name|applicant name|payee)\b/.test(
        hay,
      ) ||
      hay === 'name' ||
      /^(what is your |your )?name$/.test(hay) ||
      /^[a-z]+ name$/.test(hay)
    )
  }

  function valueUsableForQuestion(label, value) {
    const text = cleanText(value)
    if (!text) return false
    if (valueIsBareNumber(text) && !questionWantsNumber(label)) return false
    if (text.length < minUsableLength(label)) return false
    if (text.length > maxUsableLength(label)) return false
    if (looksLikeOpenResponse(label) && looksLikeWeakOpenAnswer(text)) return false
    // Full-name prompts need first + last — not a bare surname like "Song".
    if (wantsFullPersonName(label) && wordCount(text) < 2) return false
    // Short ID / name / payee boxes must not receive paragraph essays.
    if (
      looksLikeShortStructuredField(label) &&
      (wordCount(text) > 18 || (text.match(/[.!?]/g) || []).length >= 2)
    ) {
      return false
    }
    return true
  }

  function isOtherOption(label) {
    return /^other\b/.test(normalizeLabel(label))
  }

  function yesNoPolarity(text) {
    const a = normalizeLabel(text)
    if (!a || a.length > 48) return ''
    if (/^(y|yes|true|yep|yeah)$/.test(a)) return 'yes'
    if (/^(n|no|n a|na|none|never|nope|false|not applicable)$/.test(a)) return 'no'
    return ''
  }

  function choiceResembles(answer, option) {
    const a = normalizeLabel(answer)
    const b = normalizeLabel(option)
    if (!a || !b || isOtherOption(b)) return false
    if (a === b) return true
    const polar = yesNoPolarity(answer)
    if (polar && (b === 'yes' || b === 'no') && polar === b) return true
    const years = (text) => [...String(text || '').matchAll(/\b(?:19|20)\d{2}\b/g)].map((match) => match[0])
    const answerYears = years(answer)
    const optionYears = years(option)
    if (answerYears.length > 0 && optionYears.length > 0) {
      return answerYears.some((year) => optionYears.includes(year))
    }
    if (/^\d+$/.test(a) || /^\d+$/.test(b)) return false
    const shorter = a.length <= b.length ? a : b
    const longer = a.length <= b.length ? b : a
    if (shorter.length >= 4 && longer.startsWith(shorter) && /^[a-z0-9 ]*$/.test(longer.slice(shorter.length))) {
      return true
    }
    if (a.length >= 5 && b.length >= 5 && Math.abs(a.length - b.length) <= 1 && levenshtein(a, b) <= 1) {
      return true
    }
    return false
  }

  function looksLikeYearChoiceGroup(question, options) {
    const labels = (options || []).map(cleanText).filter((label) => label && !isOtherOption(label))
    if (labels.length < 2) return false
    const yearish = labels.filter(
      (label) =>
        /\b(?:19|20)\d{2}\b/.test(label) ||
        /\b(coterm|graduate student|undergrad|freshman|sophomore|junior|senior)\b/i.test(label),
    )
    if (yearish.length >= Math.max(2, Math.ceil(labels.length * 0.4))) return true
    return /\b(year|graduat|class of|cohort)\b/i.test(question || '')
  }

  function otherValueIsPlausible(question, options, value) {
    const text = cleanText(value)
    if (!text || text.length > 40) return false
    if (/\?$/.test(text)) return false
    if (normalizeLabel(text) === normalizeQuestionText(question)) return false
    if (yesNoPolarity(text)) return false
    if (!looksLikeYearChoiceGroup(question, options)) return text.length <= 40
    return (
      /\b(?:19|20)\d{2}\b/.test(text) ||
      /\b(coterm|graduate|undergrad|freshman|sophomore|junior|senior|phd|masters?)\b/i.test(text)
    )
  }

  /** Fill only blanks we already know. Unknown questions and options stay empty. */
  function planAutofill(profile, request) {
    const texts = []
    const choices = []
    const fields = Array.isArray(request?.texts) ? request.texts : []
    const groups = Array.isArray(request?.choices) ? request.choices : []
    const answers = Array.isArray(profile?.answers) ? profile.answers : []

    fields.forEach((field, index) => {
      if (!field || field.otherChoice || String(field.current || '').trim()) return
      const slot = classifySlot(field)
      let value = slot ? valueForSlot(profile, slot) : ''
      if (value && slot && !valueFitsSlot(slot, value)) value = ''
      if (!value) {
        const match = answers.find(
          (row) =>
            row &&
            questionsAreClose(field.label, row.question || row.label) &&
            cleanText(row.value || row.answer),
        )
        value = match ? cleanText(match.value || match.answer) : ''
      }
      if (value && slot && !valueFitsSlot(slot, value)) value = ''
      if (value && valueIsBareNumber(value) && !questionWantsNumber(field.label) && slot !== 'phone') {
        value = ''
      }
      if (value && !valueUsableForQuestion(field.label, value)) {
        value = ''
      }
      if (!value) return
      texts.push({ index, value })
    })

    const email = valueForSlot(profile, 'email').toLowerCase()
    groups.forEach((group, index) => {
      if (!group || (Array.isArray(group.selected) && group.selected.length > 0)) return
      const options = Array.isArray(group.options) ? group.options : []
      const stored = answers.find(
        (row) =>
          row &&
          (row.kind === 'checkbox' || row.kind === 'choice') &&
          Array.isArray(row.selected) &&
          questionsAreClose(group.question, row.question || row.label),
      )
      let values = (stored?.selected || []).map((item) => cleanText(item)).filter(Boolean)
      if (values.length === 0) {
        const textMatch = answers.find(
          (row) => row && questionsAreClose(group.question, row.question || row.label),
        )
        const text = cleanText(textMatch?.value || textMatch?.answer || '')
        if (text && (!valueIsBareNumber(text) || questionWantsNumber(group.question))) {
          values =
            group.kind === 'checkbox'
              ? text.split(/\s*(?:,|;|\/|\+|\&|\band\b)\s*/i).map((part) => part.trim()).filter(Boolean)
              : [text]
        }
      }
      const picks = []
      const unmatched = []
      for (const value of values) {
        if (isOtherOption(value) && normalizeLabel(value) === 'other') continue
        const hit = options.find((option) => choiceResembles(value, option))
        if (hit) {
          if (!picks.includes(hit)) picks.push(hit)
        } else {
          unmatched.push(value)
        }
      }
      for (const option of options) {
        const label = cleanText(option)
        if (!label || isOtherOption(label)) continue
        const recordsKnownEmail =
          Boolean(email) &&
          /\bemail\b/.test(normalizeLabel(group.question || '')) &&
          label.toLowerCase().includes(email)
        if (recordsKnownEmail && !picks.includes(label)) picks.push(label)
      }
      if (group.kind === 'choice' && picks.length > 1) picks.length = 1
      const otherOption = options.find((option) => isOtherOption(option))
      let otherText = ''
      const custom = unmatched.filter(
        (value) =>
          (!valueIsBareNumber(value) || questionWantsNumber(group.question)) &&
          otherValueIsPlausible(group.question, options, value),
      )
      if (custom.length > 0 && otherOption && (group.kind !== 'choice' || picks.length === 0)) {
        otherText = custom.join(', ')
        if (!picks.includes(otherOption)) picks.push(otherOption)
      }
      if (picks.length > 0 || otherText) choices.push({ index, options: picks, otherText })
    })

    return { texts, choices }
  }

  function summarizeProfile(profile) {
    const slots = profile?.slots || {}
    const lines = []
    for (const [key, row] of Object.entries(slots)) {
      if (!row || typeof row.value !== 'string' || !row.value.trim() || row.derived) continue
      const from = row.source === 'neopply' ? ' (Neopply)' : ''
      lines.push(`${SLOT_LABELS[key] || key}${from}: ${row.value.trim().slice(0, 240)}`)
    }
    for (const row of profile?.answers || []) {
      if (!row?.label || !(row.value || row.answer)) continue
      if (row.slot && slots[row.slot]?.value === row.value) continue
      const from = row.source === 'neopply' ? ' (Neopply)' : ''
      lines.push(`${row.label}${from}: ${String(row.value || row.answer).trim().slice(0, 240)}`)
      if (lines.length >= 24) break
    }
    return lines.join('\n')
  }

  self.PadderApplicantProfile = {
    PROFILE_KEY,
    TRACK_KEY,
    FORGOTTEN_KEY,
    SLOT_LABELS,
    readProfile,
    readForgotten,
    rememberObservations,
    forgetFact,
    forgetAnswerLabel,
    forgetAnswerLabels,
    clearProfile,
    clearHistory,
    isForgottenFact,
    canReviveForgotten,
    normalizeLabel,
    questionsAreClose,
    summarizeProfile,
    classifySlot,
    planAutofill,
    isTrackingEnabled,
    setTrackingEnabled,
    sanitizeProfile,
  }
})()
