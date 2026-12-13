/**
 * Applicant profile memory for the form copilot.
 * Loaded by the MV3 service worker via importScripts.
 */
;(() => {
  const PROFILE_KEY = 'padderApplicantProfile'
  const TRACK_KEY = 'padderTrackAnswersAcrossForms'
  const MAX_ANSWERS = 160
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
    if (/^(n\/a|na|none|null|undefined|not provided|-|—)$/i.test(value)) return true
    return false
  }

  function isJunkLabel(label) {
    const n = normalizeLabel(label)
    if (!n) return true
    if (/^(answer|field|your answer|input|textarea|text|search|query)$/.test(n)) return true
    if (/\b(password|passwd|otp|captcha|cvv|ssn|social security)\b/.test(n)) return true
    return false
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
      (/\b(full name|legal name|your name|applicant name|student name)\b/.test(hay) ||
        hay === 'name' ||
        /^(what is your |your )?name$/.test(hay)) &&
      !/\b(school|file|user name|username|company|organization|team|event|program)\b/.test(hay)
    ) {
      return 'full_name'
    }
    if (looksLikeEmail(cleanText(obs.value)) && hay.length < 24) return 'email'
    return null
  }

  function valueFitsSlot(slot, value) {
    const text = cleanText(value)
    if (!text || isJunkValue(text)) return false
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
    if (slot === 'full_name' || slot === 'parent_guardian_name' || slot === 'emergency_contact_name') {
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
      if (!prev.corrected && meta.updatedAt) prev.updatedAt = Math.min(prev.updatedAt || meta.updatedAt, meta.updatedAt)
      if (meta.source === 'neopply' && !prev.corrected) prev.source = 'neopply'
      return
    }
    // A correction replaces a bad autofill. Otherwise keep a Neopply value.
    if (prev?.source === 'neopply' && meta.source !== 'neopply' && !meta.derived && !meta.corrected) {
      return
    }
    profile.slots[key] = {
      value: next,
      label: SLOT_LABELS[key] || key,
      question: meta.question || prev?.question || '',
      source: meta.corrected ? 'fill' : meta.source || 'fill',
      hostname: meta.hostname || '',
      derived: Boolean(meta.derived),
      corrected: Boolean(meta.corrected || prev?.corrected),
      updatedAt: meta.updatedAt,
    }
  }

  function answerKind(obs) {
    if (obs.kind === 'checkbox' || obs.kind === 'choice' || obs.kind === 'text') return obs.kind
    if (Array.isArray(obs.options) && obs.options.length > 0) {
      return obs.kind === 'choice' ? 'choice' : 'checkbox'
    }
    return 'text'
  }

  function rememberOne(profile, obs, now) {
    const value = cleanText(obs.value || (Array.isArray(obs.selected) ? obs.selected.join(', ') : ''))
    if (!value || isJunkValue(value)) return
    const label = cleanText(obs.label || obs.question || SLOT_LABELS[obs.slot] || '')
    const kind = answerKind(obs)
    const slot = kind === 'text' ? obs.slot || classifySlot({ ...obs, value, label }) : null
    const source = obs.source === 'neopply' ? 'neopply' : obs.source || 'fill'
    const stamped = Number(obs.updatedAt)
    const meta = {
      source,
      hostname: obs.hostname || '',
      question: label,
      updatedAt: Number.isFinite(stamped) && stamped > 0 ? stamped : now,
      derived: false,
      corrected: obs.corrected === true,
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
    const row = {
      id,
      label: label.slice(0, 220),
      question: label.slice(0, 220),
      value,
      answer: value,
      kind,
      options: Array.isArray(obs.options) ? obs.options.map((item) => cleanText(item)).filter(Boolean).slice(0, 40) : [],
      selected: Array.isArray(obs.selected) ? obs.selected.map((item) => cleanText(item)).filter(Boolean).slice(0, 40) : [],
      slot: slot && valueFitsSlot(slot, value) ? slot : null,
      source: kind === 'text' && obs.fieldKey ? (source === 'neopply' ? 'neopply' : 'doc') : source,
      hostname: meta.hostname,
      fieldKey: typeof obs.fieldKey === 'string' ? obs.fieldKey : '',
      documentId: typeof obs.documentId === 'string' ? obs.documentId : '',
      corrected: Boolean(meta.corrected),
      updatedAt: meta.updatedAt,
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

    const keptAnswers = answers.filter((row) => {
      if (!row || !row.label || !(row.value || row.answer)) return false
      const value = String(row.value || row.answer).trim()
      const nameSlot = classifySlot({ label: row.label || row.question || '', value })
      if (
        (nameSlot === 'full_name' || nameSlot === 'given_name' || nameSlot === 'family_name') &&
        NOT_A_NAME.test(value)
      ) {
        return false
      }
      return true
    })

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
      const now = Date.now()
      for (const obs of usable) {
        if (!obs || typeof obs !== 'object') continue
        rememberOne(profile, obs, now)
      }
      return writeProfile(profile)
    })
  }

  function forgetFact(kind, key) {
    return enqueue(async () => {
      const profile = await readProfile()
      if (kind === 'slot' && key) {
        const prev = profile.slots[key]
        delete profile.slots[key]
        if (key === 'full_name') {
          if (profile.slots.given_name?.derived) delete profile.slots.given_name
          if (profile.slots.family_name?.derived) delete profile.slots.family_name
        }
        profile.answers = profile.answers.filter(
          (row) => !(row.slot === key && prev && row.value === prev.value),
        )
      }
      if (kind === 'answer' && key) {
        profile.answers = profile.answers.filter((row) => row.id !== key)
      }
      return writeProfile(profile)
    })
  }

  function forgetAnswerLabel(label) {
    const id = normalizeLabel(label)
    if (!id) return readProfile()
    return forgetFact('answer', id)
  }

  function clearProfile() {
    return enqueue(async () => writeProfile(emptyProfile()))
  }

  function clearHistory(from, to) {
    return enqueue(async () => {
      const profile = await readProfile()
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
    return /\b(phone|mobile|cell|telephone|tel|zip|postal|postcode|year|grade|age|dob|birth|birthday|number|how many|quantity|count|extension|ssn|id)\b/.test(
      hay,
    )
  }

  function isOtherOption(label) {
    return /^other\b/.test(normalizeLabel(label))
  }

  function choiceResembles(answer, option) {
    const a = normalizeLabel(answer)
    const b = normalizeLabel(option)
    if (!a || !b || isOtherOption(b)) return false
    if (a === b) return true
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
          values = group.kind === 'checkbox' ? text.split(/\s*,\s*/) : [text]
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
        (value) => !valueIsBareNumber(value) || questionWantsNumber(group.question),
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
    SLOT_LABELS,
    readProfile,
    rememberObservations,
    forgetFact,
    forgetAnswerLabel,
    clearProfile,
    clearHistory,
    questionsAreClose,
    summarizeProfile,
    classifySlot,
    planAutofill,
    isTrackingEnabled,
    setTrackingEnabled,
    sanitizeProfile,
  }
})()
