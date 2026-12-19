import { createGroq } from '@ai-sdk/groq'
import { generateText } from 'ai'

export type MatchQuestion = {
  index: number
  kind?: string
  label: string
  options?: string[]
}

export type MatchAnswer = {
  index: number
  label: string
  value: string
  kind?: string
  options?: string[]
  selected?: string[]
}

export type AnswerMatch = {
  question: number
  answer: number
  relation: 'same' | 'partial'
  /** Free-text answer, or a single choice label. Prefer `values` for multi-select. */
  value?: string
  /** Checkbox / multi-select option labels that should be checked. */
  values?: string[]
  score?: number
  /** Short note on what the question is asking for (debug / future UI). */
  ask?: string
}

export type MatchFormAnswersInput = {
  questions?: MatchQuestion[]
  answers?: MatchAnswer[]
}

const MATCH_SYSTEM = `You fill forms from saved history using a 3-step judgment, not keyword overlap.

For EACH question, think in this order:
1) ASK — What is this question actually asking for? Name the intent in a few words
   (e.g. "roommate personal note", "college majors multi-select", "graduation year",
   "email address", "injury yes/no"). Ignore shared topic words if the ask differs.
2) FIT — Among saved answers, which content (if any) actually supplies that ask?
   Judge the VALUE, not just the saved question title. Prefer the best content.
   Reject content that is the wrong type even when the label looks similar:
   - link lists / search results / URLs for a personal or roommate prompt
   - slogans, memes, placeholder text (asdf…), or form-closing boilerplate
     ("Thank you for your interest…") for a thoughtful open response
   - a generic "anything else / additional comments" line when a real personal
     essay or roommate note exists — shared words like "know about you" are not enough
   - a job title or hobby for a year/class question
   - full name for school name (and similar identity mismatches)
3) RENDER — If fit is good enough, adapt the content to the control:
   - text / textarea: use (or lightly keep) the prose; relation=same if usable as-is,
     relation=partial if same topic but needs rewrite for this prompt
   - single choice: set value to exactly one of the provided options
   - checkbox / multi-select: set values to EVERY matching option (array).
     Split compound saved answers like "Political Science + Design" or
     "Political Science, Design" into separate options when both appear in the list.
   - Yes/No: map N/A, NA, none, never, no → "No"; yes/yep/true → "Yes"
   - Other: only for a short custom answer missing from the list — never essays,
     question text, signatures, or link dumps

Scoring:
- same: score >= 70, content answers this ask now (after render)
- partial: score 45-69, right topic/material but needs rewrite before use
- omit the question when nothing fits (score < 45 or wrong content type)

Important for essays / roommate / open writing:
- If the saved answer is already for this same (or nearly identical) prompt and the
  prose genuinely answers it, relation MUST be same — autofill it.
- Do not mark a good existing roommate note as partial just because it is long.
- partial is only when the ask differs enough that the draft needs rework
  (e.g. a top-3 list reused for a full roommate letter).

Examples of same:
- Saved majors "Political Science + Design" → checkbox options Political Science + Design
  → values: ["Political Science","Design"]
- Saved "2027" → Year options including 2027 → value: "2027"
- Saved Stanford roommate note → the same Stanford roommate question → same

Examples of partial:
- Harvard roommate top-3 list vs Stanford roommate note (same person facts, different prompt)

Examples to OMIT (do not match):
- Roommate / "get to know you" ask + a blob of website URLs
- Roommate ask + "Todd to Win!!!!"
- Roommate / top-3 ask + "Thank you for your interest in the asdf…"
  (boilerplate from an "anything else" field — even if labels share words)
- Year ask + "Orchestra conductor"
- Factual / logistics asks (API volume, credentials, sharing policy, counts)
  + a roommate essay or other personal note that does not answer that ask

When both a weak catch-all answer and a real personal essay exist, pick the essay
(or omit the weak one). Never autofill boilerplate because the saved question
said "know about you".

Return JSON only:
{"matches":[{"question":0,"answer":2,"relation":"same","score":92,"ask":"college majors","value":"Political Science","values":["Political Science","Design"]}]}
Include ask and score. For checkboxes prefer values[]. Prefer the best same match. Omit weak matches.`

const REFINE_SYSTEM = `Rewrite the saved answer so it answers the current question.
Keep the person's facts, voice, and details.
Change structure, length, and emphasis so the draft fits the new prompt.
Do not invent facts, examples, or details that are not in the saved answer.
Return only the rewritten answer.`

const JUDGE_SAVE_SYSTEM = `You decide whether a captured form field should be stored in Saved details for later autofill / reuse.

For EACH item, answer: is this a real form question with a real answer (not page chrome)?

SAVE (save=true) when it is a genuine form Q&A, including:
- identity / contact (name, email, phone, address)
- school, major, grade, organization, LinkedIn, role, title
- essays, short answers, personal statements, descriptions, locations
- multi-choice / checkbox answers with meaningful option text (Yes/No, funds, majors, years)
- numeric / money / date answers on forms (amounts, totals, quantities, years)
- event / reimbursement / application details the person typed or selected

REJECT (save=false) ONLY when it is clearly not a form answer, such as:
- site filters, search, sort, nav, "All …" defaults, event calendars
- login / SSO / campus IDs (SUNet, username), OTP / verification codes
- email compose / mail thread chrome
- Google Maps / "Popular times" / business hours chips
- legal waivers, "I agree", "I represent…", checkbox DOM values like on/true
- UI scraps, mashed labels, empty or stopword answers ("but", "on")
- one-off site settings (CMS toggles, "release grades", dashboard chrome)
- course catalog rows mistaken for questions
- answers that merely repeat or prefix the scraped label

Prefer save=true for real Google Forms / application / survey answers.
Ambiguous site chrome → save=false. Ambiguous form answers → save=true.
Return JSON only:
{"decisions":[{"index":0,"save":true,"reason":"email address"},{"index":1,"save":false,"reason":"site filter"}]}
Include every item index exactly once.`

export type JudgeSaveItem = {
  index: number
  kind?: string
  label: string
  value: string
  options?: string[]
  hostname?: string
}

export type JudgeSaveDecision = {
  index: number
  save: boolean
  reason?: string
}

export type JudgeSaveInput = {
  items?: JudgeSaveItem[]
}

function clip(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

export function matchFormAnswersPrompt(input: MatchFormAnswersInput): string {
  const questions = (input.questions || []).slice(0, 40).map((question, index) => {
    const options = Array.isArray(question.options)
      ? question.options.map((item) => clip(item, 80)).filter(Boolean).slice(0, 24)
      : []
    return {
      index: Number.isInteger(question.index) ? question.index : index,
      kind: clip(question.kind || 'text', 20) || 'text',
      label: clip(question.label, 280),
      options,
    }
  })
  const answers = (input.answers || []).slice(0, 48).map((answer, index) => {
    const options = Array.isArray(answer.options)
      ? answer.options.map((item) => clip(item, 80)).filter(Boolean).slice(0, 24)
      : []
    const selected = Array.isArray(answer.selected)
      ? answer.selected.map((item) => clip(item, 80)).filter(Boolean).slice(0, 12)
      : []
    return {
      index: Number.isInteger(answer.index) ? answer.index : index,
      kind: clip(answer.kind || 'text', 20) || 'text',
      label: clip(answer.label, 280),
      value: clip(answer.value, 420),
      options,
      selected,
    }
  })
  return JSON.stringify({ questions, answers })
}

function extractJsonObject(raw: string): unknown {
  const text = String(raw || '')
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

function normalizeValues(item: Record<string, unknown>): string[] {
  const fromArray = Array.isArray(item.values)
    ? item.values.map((entry) => clip(entry, 200)).filter(Boolean)
    : []
  if (fromArray.length > 0) return [...new Set(fromArray)].slice(0, 24)
  const value = typeof item.value === 'string' ? item.value.trim() : ''
  if (!value) return []
  return [value.slice(0, 4000)]
}

export function parseMatchResponse(
  raw: string,
  questionCount: number,
  answerCount: number,
): AnswerMatch[] {
  const parsed = extractJsonObject(raw) as { matches?: unknown } | null
  const rows = Array.isArray(parsed?.matches) ? parsed.matches : []
  const out: AnswerMatch[] = []
  const seen = new Set<number>()
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const item = row as Record<string, unknown>
    const question = Number(item.question)
    const answer = Number(item.answer)
    const relation = item.relation === 'partial' ? 'partial' : item.relation === 'same' ? 'same' : ''
    if (!relation) continue
    if (!Number.isInteger(question) || question < 0 || question >= questionCount) continue
    if (!Number.isInteger(answer) || answer < 0 || answer >= answerCount) continue
    if (seen.has(question)) continue
    seen.add(question)
    const values = normalizeValues(item)
    const value =
      typeof item.value === 'string' && item.value.trim()
        ? item.value.trim().slice(0, 4000)
        : values.join(', ')
    const scoreRaw = Number(item.score)
    const score = Number.isFinite(scoreRaw) ? Math.max(0, Math.min(100, Math.round(scoreRaw))) : undefined
    if (relation === 'same' && typeof score === 'number' && score < 55) continue
    if (relation === 'partial' && typeof score === 'number' && score < 40) continue
    const ask = typeof item.ask === 'string' ? clip(item.ask, 120) : ''
    const rowOut: AnswerMatch = { question, answer, relation }
    if (value) rowOut.value = value
    if (values.length > 1 || (values.length === 1 && Array.isArray(item.values))) {
      rowOut.values = values
    }
    if (typeof score === 'number') rowOut.score = score
    if (ask) rowOut.ask = ask
    out.push(rowOut)
  }
  return out
}

export function sanitizeRefinedAnswer(raw: string): string {
  let text = String(raw || '').trim()
  text = text.replace(/^```(?:\w+)?\s*/i, '').replace(/\s*```$/i, '').trim()
  text = text.replace(/^(rewritten answer|answer|refined):\s*/i, '').trim()
  return text.slice(0, 8000)
}

function matchModelId(): string {
  return process.env.GROQ_FORM_MATCH_MODEL ?? process.env.GROQ_FORM_TAB_MODEL ?? 'openai/gpt-oss-20b'
}

export async function matchFormAnswers(
  input: MatchFormAnswersInput,
  groqApiKey: string,
): Promise<AnswerMatch[]> {
  const questions = Array.isArray(input.questions) ? input.questions : []
  const answers = Array.isArray(input.answers) ? input.answers : []
  if (questions.length === 0 || answers.length === 0) return []
  const prompt = matchFormAnswersPrompt({ questions, answers })
  const groq = createGroq({ apiKey: groqApiKey })
  const result = await generateText({
    model: groq(matchModelId()),
    system: MATCH_SYSTEM,
    prompt,
    maxOutputTokens: 3200,
    temperature: 0,
  })
  return parseMatchResponse(result.text || '', questions.length, answers.length)
}

export async function refineFormAnswer(
  input: { question?: string; previousQuestion?: string; answer?: string },
  groqApiKey: string,
): Promise<string> {
  const question = clip(input.question, 800)
  const previousQuestion = clip(input.previousQuestion, 800)
  const answer = String(input.answer || '').trim().slice(0, 6000)
  if (!question || !answer) return ''
  const groq = createGroq({ apiKey: groqApiKey })
  const result = await generateText({
    model: groq(matchModelId()),
    system: REFINE_SYSTEM,
    prompt: [
      `Current question:\n${question}`,
      previousQuestion ? `Previous question:\n${previousQuestion}` : '',
      `Saved answer:\n${answer}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
    maxOutputTokens: 1600,
    temperature: 0.2,
  })
  return sanitizeRefinedAnswer(result.text || '')
}

export function judgeSavePrompt(input: JudgeSaveInput): string {
  const items = (input.items || []).slice(0, 32).map((item, index) => {
    const options = Array.isArray(item.options)
      ? item.options.map((entry) => clip(entry, 80)).filter(Boolean).slice(0, 16)
      : []
    return {
      index: Number.isInteger(item.index) ? item.index : index,
      kind: clip(item.kind || 'text', 20) || 'text',
      label: clip(item.label, 280),
      value: clip(item.value, 320),
      options,
      hostname: clip(item.hostname, 80),
    }
  })
  return JSON.stringify({ items })
}

export function parseJudgeSaveResponse(raw: string, itemCount: number): JudgeSaveDecision[] {
  const parsed = extractJsonObject(raw) as { decisions?: unknown } | null
  const rows = Array.isArray(parsed?.decisions) ? parsed.decisions : []
  const byIndex = new Map<number, JudgeSaveDecision>()
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const item = row as Record<string, unknown>
    const index = Number(item.index)
    if (!Number.isInteger(index) || index < 0 || index >= itemCount) continue
    if (byIndex.has(index)) continue
    const save = item.save === true || item.save === 'true' || item.save === 1
    const reason = typeof item.reason === 'string' ? clip(item.reason, 120) : ''
    const decision: JudgeSaveDecision = { index, save: Boolean(save) }
    if (reason) decision.reason = reason
    byIndex.set(index, decision)
  }
  // Missing indexes default to reject — prefer precision over scooping junk.
  const out: JudgeSaveDecision[] = []
  for (let i = 0; i < itemCount; i += 1) {
    out.push(byIndex.get(i) || { index: i, save: false, reason: 'missing decision' })
  }
  return out
}

export async function judgeSaveObservations(
  input: JudgeSaveInput,
  groqApiKey: string,
): Promise<JudgeSaveDecision[]> {
  const items = Array.isArray(input.items) ? input.items : []
  if (items.length === 0) return []
  const prompt = judgeSavePrompt({ items })
  const groq = createGroq({ apiKey: groqApiKey })
  const result = await generateText({
    model: groq(matchModelId()),
    system: JUDGE_SAVE_SYSTEM,
    prompt,
    maxOutputTokens: 1600,
    temperature: 0,
  })
  return parseJudgeSaveResponse(result.text || '', Math.min(items.length, 32))
}

export { MATCH_SYSTEM, REFINE_SYSTEM, JUDGE_SAVE_SYSTEM }
