/** Match stored applicant facts to the field currently open in the copilot. */

export type ProfileSlot = {
  value: string
  label: string
  question?: string
  source?: string
  hostname?: string
  derived?: boolean
  updatedAt?: number
}

export type ProfileAnswer = {
  id: string
  label: string
  question?: string
  value: string
  answer?: string
  kind?: 'text' | 'choice' | 'checkbox'
  options?: string[]
  selected?: string[]
  slot?: string | null
  source?: string
  hostname?: string
  fieldKey?: string
  documentId?: string
  updatedAt?: number
}

export type ApplicantProfile = {
  version?: number
  slots: Record<string, ProfileSlot>
  answers: ProfileAnswer[]
}

export type ProfileSuggestion = {
  id: string
  label: string
  value: string
  reason: 'profile' | 'similar' | 'page'
  source?: string
}

export type FieldHint = {
  label: string
  value?: string
  autocomplete?: string
  name?: string
  inputType?: string
  placeholder?: string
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

const SLOT_LABELS: Record<string, string> = {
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

export function normalizeQuestionText(text: string): string {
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

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length
  const row = new Array<number>(b.length + 1)
  for (let j = 0; j <= b.length; j++) row[j] = j
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j] ?? 0
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1
      row[j] = Math.min((row[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, prev + cost)
      prev = tmp
    }
  }
  return row[b.length] ?? 0
}

function tokenClose(a: string, b: string): boolean {
  if (a === b) return true
  if (a.length < 5 || b.length < 5) return false
  if (Math.abs(a.length - b.length) > 1) return false
  return levenshtein(a, b) <= 1
}

function contentTokens(text: string): string[] {
  return normalizeQuestionText(text)
    .split(' ')
    .filter((word) => word && !STOP_WORDS.has(word))
}

function tokensAlign(left: string[], right: string[]): boolean {
  if (left.length === 0 || right.length === 0) return false
  const used = new Set<number>()
  let extras = 0
  for (const token of left) {
    let found = -1
    for (let i = 0; i < right.length; i++) {
      if (used.has(i)) continue
      const other = right[i] ?? ''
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
    const extra = right[i] ?? ''
    if (!MODIFIERS.has(extra)) return false
    extras += 1
  }
  if (extras > 2 || used.size === 0) return false
  return true
}

const COUNT_FRAME = new Set(['many', 'much', 'number', 'numbers', 'count', 'quantity', 'total'])
const COUNT_FILLER = new Set([
  'want', 'wanted', 'need', 'needs', 'like', 'likes', 'prefer', 'prefers', 'looking', 'seeking',
])

function isCountQuestion(text: string): boolean {
  return /\bhow many\b|\bhow much\b|\bnumber of\b|\bquantity of\b/.test(text)
}

function countSubjects(text: string): string[] {
  return contentTokens(text).filter((word) => !COUNT_FRAME.has(word) && !COUNT_FILLER.has(word))
}

export function questionsAreClose(left: string, right: string): boolean {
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

export function classifyFieldSlot(field: FieldHint): string | null {
  const autocomplete = String(field.autocomplete || '')
    .toLowerCase()
    .split(/\s+/)
    .pop()
  const autoMap: Record<string, string> = {
    name: 'full_name',
    'given-name': 'given_name',
    'family-name': 'family_name',
    email: 'email',
    tel: 'phone',
    bday: 'date_of_birth',
    sex: 'sex',
    'street-address': 'address_line1',
    'address-line1': 'address_line1',
    'address-line2': 'address_line2',
    'address-level2': 'address_city',
    'address-level1': 'address_state',
    'postal-code': 'address_postal_code',
    country: 'address_country',
    organization: 'organization',
  }
  if (autocomplete && autoMap[autocomplete]) return autoMap[autocomplete]
  if (String(field.inputType || '').toLowerCase() === 'email') return 'email'
  if (String(field.inputType || '').toLowerCase() === 'tel') return 'phone'

  const hay = normalizeQuestionText(
    [field.label, field.name, field.placeholder].filter(Boolean).join(' '),
  )
  if (!hay) return null
  const parentish = /\b(parent|guardian|mother|father)\b/.test(hay)
  const emergency = /\bemergency\b/.test(hay)
  if (parentish && /\bemail\b/.test(hay)) return 'parent_guardian_email'
  if (parentish && /\b(phone|mobile|cell)\b/.test(hay)) return 'parent_guardian_phone'
  if (parentish) return 'parent_guardian_name'
  if (emergency && /\b(phone|mobile|cell)\b/.test(hay)) return 'emergency_contact_phone'
  if (emergency) return 'emergency_contact_name'
  if (/\b(first name|given name|forename)\b/.test(hay)) return 'given_name'
  if (/\b(last name|family name|surname)\b/.test(hay)) return 'family_name'
  if (/\bemail\b/.test(hay)) return 'email'
  if (/\b(phone|mobile|cell|telephone)\b/.test(hay)) return 'phone'
  if (/\b(date of birth|birth date|birthday|dob)\b/.test(hay)) return 'date_of_birth'
  if (/\b(sex|gender)\b/.test(hay)) return 'sex'
  if (/\b(city|town)\b/.test(hay)) return 'address_city'
  if (/\b(state|province)\b/.test(hay)) return 'address_state'
  if (/\b(zip|postal|postcode)\b/.test(hay)) return 'address_postal_code'
  if (/\bcountry\b/.test(hay)) return 'address_country'
  if (/\b(street|address)\b/.test(hay) && !/\bemail\b/.test(hay)) {
    return /\bstreet\b/.test(hay) ? 'address_line1' : 'address'
  }
  if (/\b(school|university|college)\b/.test(hay) && hay.length <= 56) return 'school'
  if (
    !/\bmajor time\b|\bmajor commitments?\b/.test(hay) &&
    hay.length <= 48 &&
    (/\b(academic major|intended major|field of study|your major)\b/.test(hay) || hay === 'major')
  ) {
    return 'major'
  }
  if (/\blinkedin\b/.test(hay)) return 'linkedin'
  if (
    /\b(personal statement|statement of purpose)\b/.test(hay) ||
    /\babout yourself\b/.test(hay)
  ) {
    return 'personal_statement'
  }
  if (
    (/\b(full name|legal name|your name)\b/.test(hay) || hay === 'name' || /\bname\b/.test(hay)) &&
    !/\b(school|file|username|company|organization)\b/.test(hay)
  ) {
    return 'full_name'
  }
  return null
}

function slotValue(profile: ApplicantProfile, key: string): string {
  return profile.slots?.[key]?.value?.trim() || ''
}

function composedName(profile: ApplicantProfile): string {
  return (
    slotValue(profile, 'full_name') ||
    [slotValue(profile, 'given_name'), slotValue(profile, 'family_name')]
      .filter(Boolean)
      .join(' ')
  )
}

function composedAddress(profile: ApplicantProfile): string {
  return (
    slotValue(profile, 'address') ||
    [
      slotValue(profile, 'address_line1'),
      slotValue(profile, 'address_line2'),
      slotValue(profile, 'address_city'),
      slotValue(profile, 'address_state'),
      slotValue(profile, 'address_postal_code'),
      slotValue(profile, 'address_country'),
    ]
      .filter(Boolean)
      .join(', ')
  )
}

function valueForSlot(profile: ApplicantProfile, slot: string): string {
  if (slot === 'full_name') return composedName(profile)
  if (slot === 'given_name') {
    return slotValue(profile, 'given_name') || composedName(profile).split(/\s+/)[0] || ''
  }
  if (slot === 'family_name') {
    const stored = slotValue(profile, 'family_name')
    if (stored) return stored
    const parts = composedName(profile).split(/\s+/).filter(Boolean)
    return parts.length > 1 ? parts.slice(1).join(' ') : ''
  }
  if (slot === 'address') return composedAddress(profile)
  if (slot === 'address_line1') {
    return slotValue(profile, 'address_line1') || composedAddress(profile)
  }
  return slotValue(profile, slot)
}

function preview(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function alreadyFilled(current: string, suggestion: string): boolean {
  const a = current.replace(/\s+/g, ' ').trim().toLowerCase()
  const b = suggestion.replace(/\s+/g, ' ').trim().toLowerCase()
  return Boolean(a) && a === b
}

export function suggestProfileReuse(opts: {
  field: FieldHint
  profile: ApplicantProfile | null | undefined
  pageFields?: Array<{ label: string; plaintext: string }>
  currentText?: string
}): ProfileSuggestion[] {
  const profile = opts.profile
  if (!profile) return []
  const current = (opts.currentText ?? opts.field.value ?? '').trim()
  const out: ProfileSuggestion[] = []
  const seen = new Set<string>()

  const push = (item: ProfileSuggestion) => {
    const value = preview(item.value)
    if (!value || alreadyFilled(current, value)) return
    const key = value.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push({ ...item, value })
  }

  const slot = classifyFieldSlot(opts.field)
  if (slot) {
    const value = valueForSlot(profile, slot)
    if (value) {
      push({
        id: `slot:${slot}`,
        label: SLOT_LABELS[slot] || slot,
        value,
        reason: 'profile',
        source: profile.slots?.[slot]?.source,
      })
    }
  }

  const answers = [...(profile.answers || [])].sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
  )
  let exact: ProfileAnswer | undefined
  let fuzzy: ProfileAnswer | undefined
  const currentNorm = normalizeQuestionText(opts.field.label)
  for (const answer of answers) {
    if (!answer?.label || !answer.value) continue
    if (!questionsAreClose(opts.field.label, answer.label)) continue
    if (normalizeQuestionText(answer.label) === currentNorm) {
      exact = answer
      break
    }
    if (!fuzzy) fuzzy = answer
  }
  const similar = exact || fuzzy
  if (similar) {
    push({
      id: `answer:${similar.id}`,
      label: similar.label,
      value: similar.value,
      reason: 'similar',
      source: similar.source,
    })
  }

  for (const page of opts.pageFields || []) {
    const text = (page.plaintext || '').trim()
    if (!text || !page.label) continue
    if (normalizeQuestionText(page.label) === currentNorm && text === current) continue
    if (
      questionsAreClose(opts.field.label, page.label) ||
      (slot && classifyFieldSlot({ label: page.label }) === slot)
    ) {
      push({
        id: `page:${normalizeQuestionText(page.label)}`,
        label: page.label,
        value: text,
        reason: 'page',
      })
    }
  }

  return out.slice(0, 4)
}

export function profileFactList(profile: ApplicantProfile | null | undefined): Array<{
  id: string
  kind: 'slot' | 'answer'
  key: string
  label: string
  value: string
  source?: string
}> {
  if (!profile) return []
  const rows: Array<{
    id: string
    kind: 'slot' | 'answer'
    key: string
    label: string
    value: string
    source?: string
  }> = []
  const preferred = [
    'full_name',
    'given_name',
    'family_name',
    'email',
    'phone',
    'date_of_birth',
    'address',
    'school',
    'personal_statement',
  ]
  const keys = [
    ...preferred.filter((key) => profile.slots?.[key]?.value),
    ...Object.keys(profile.slots || {}).filter((key) => !preferred.includes(key)),
  ]
  for (const key of keys) {
    const slot = profile.slots[key]
    if (!slot?.value?.trim() || slot.derived) continue
    rows.push({
      id: `slot:${key}`,
      kind: 'slot',
      key,
      label: slot.label || SLOT_LABELS[key] || key,
      value: slot.value.trim(),
      source: slot.source,
    })
  }
  for (const answer of profile.answers || []) {
    const value = (answer?.value || answer?.answer || '').trim()
    if (!value) continue
    if (answer.slot && profile.slots?.[answer.slot]?.value === value) continue
    rows.push({
      id: `answer:${answer.id}`,
      kind: 'answer',
      key: answer.id,
      label: answer.question || answer.label,
      value,
      source: answer.source,
    })
  }
  return rows.slice(0, 24)
}

export function sourceLabel(source?: string): string {
  if (source === 'neopply') return 'Neopply'
  if (source === 'doc') return 'Saved doc'
  return ''
}

export function profileFactsForAgent(profile: ApplicantProfile | null | undefined): string {
  return profileFactList(profile)
    .map((row) => `${row.label}: ${row.value.slice(0, 240)}`)
    .join('\n')
}
