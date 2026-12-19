import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import { corsJson, corsOptions } from '../_shared/cors.ts'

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

function clip(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function matchPrompt(body: {
  questions?: Array<Record<string, unknown>>
  answers?: Array<Record<string, unknown>>
}): string {
  const questions = (Array.isArray(body.questions) ? body.questions : []).slice(0, 40).map((question, index) => ({
    index: Number.isInteger(question.index) ? question.index : index,
    kind: clip(question.kind || 'text', 20) || 'text',
    label: clip(question.label, 280),
    options: Array.isArray(question.options)
      ? question.options.map((item) => clip(item, 80)).filter(Boolean).slice(0, 24)
      : [],
  }))
  const answers = (Array.isArray(body.answers) ? body.answers : []).slice(0, 48).map((answer, index) => ({
    index: Number.isInteger(answer.index) ? answer.index : index,
    kind: clip(answer.kind || 'text', 20) || 'text',
    label: clip(answer.label, 280),
    value: clip(answer.value, 420),
    options: Array.isArray(answer.options)
      ? answer.options.map((item) => clip(item, 80)).filter(Boolean).slice(0, 24)
      : [],
    selected: Array.isArray(answer.selected)
      ? answer.selected.map((item) => clip(item, 80)).filter(Boolean).slice(0, 12)
      : [],
  }))
  return JSON.stringify({ questions, answers })
}

function clipAsk(value: unknown, max: number): string {
  return clip(value, max)
}

function normalizeMatchValues(item: Record<string, unknown>): string[] {
  const fromArray = Array.isArray(item.values)
    ? item.values.map((entry) => clip(entry, 200)).filter(Boolean)
    : []
  if (fromArray.length > 0) return [...new Set(fromArray)].slice(0, 24)
  const value = typeof item.value === 'string' ? item.value.trim() : ''
  if (!value) return []
  return [value.slice(0, 4000)]
}

function parseMatches(raw: string, questionCount: number, answerCount: number) {
  const text = String(raw || '')
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return []
  let parsed: { matches?: unknown } | null = null
  try {
    parsed = JSON.parse(text.slice(start, end + 1)) as { matches?: unknown }
  } catch {
    return []
  }
  const rows = Array.isArray(parsed?.matches) ? parsed.matches : []
  const out: Array<{
    question: number
    answer: number
    relation: 'same' | 'partial'
    value?: string
    values?: string[]
    score?: number
    ask?: string
  }> = []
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
    const values = normalizeMatchValues(item)
    const value =
      typeof item.value === 'string' && item.value.trim()
        ? item.value.trim().slice(0, 4000)
        : values.join(', ')
    const scoreRaw = Number(item.score)
    const score = Number.isFinite(scoreRaw) ? Math.max(0, Math.min(100, Math.round(scoreRaw))) : undefined
    if (relation === 'same' && typeof score === 'number' && score < 55) continue
    if (relation === 'partial' && typeof score === 'number' && score < 40) continue
    const ask = typeof item.ask === 'string' ? clipAsk(item.ask, 120) : ''
    const rowOut: {
      question: number
      answer: number
      relation: 'same' | 'partial'
      value?: string
      values?: string[]
      score?: number
      ask?: string
    } = { question, answer, relation }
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

function sanitizeRefinedAnswer(raw: string): string {
  let text = String(raw || '').trim()
  text = text.replace(/^```(?:\w+)?\s*/i, '').replace(/\s*```$/i, '').trim()
  text = text.replace(/^(rewritten answer|answer|refined):\s*/i, '').trim()
  return text.slice(0, 8000)
}

function judgeSavePrompt(body: { items?: Array<Record<string, unknown>> }): string {
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 32).map((item, index) => ({
    index: Number.isInteger(item.index) ? item.index : index,
    kind: clip(item.kind || 'text', 20) || 'text',
    label: clip(item.label, 280),
    value: clip(item.value, 320),
    options: Array.isArray(item.options)
      ? item.options.map((entry) => clip(entry, 80)).filter(Boolean).slice(0, 16)
      : [],
    hostname: clip(item.hostname, 80),
  }))
  return JSON.stringify({ items })
}

function parseJudgeDecisions(raw: string, itemCount: number) {
  const text = String(raw || '')
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  const byIndex = new Map<number, { index: number; save: boolean; reason?: string }>()
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1)) as { decisions?: unknown }
      const rows = Array.isArray(parsed?.decisions) ? parsed.decisions : []
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue
        const item = row as Record<string, unknown>
        const index = Number(item.index)
        if (!Number.isInteger(index) || index < 0 || index >= itemCount) continue
        if (byIndex.has(index)) continue
        const save = item.save === true || item.save === 'true' || item.save === 1
        const reason = typeof item.reason === 'string' ? clip(item.reason, 120) : ''
        const decision: { index: number; save: boolean; reason?: string } = {
          index,
          save: Boolean(save),
        }
        if (reason) decision.reason = reason
        byIndex.set(index, decision)
      }
    } catch {
      /* fall through to defaults */
    }
  }
  const out: Array<{ index: number; save: boolean; reason?: string }> = []
  for (let i = 0; i < itemCount; i += 1) {
    out.push(byIndex.get(i) || { index: i, save: false, reason: 'missing decision' })
  }
  return out
}

async function groqChat(
  groqKey: string,
  modelId: string,
  system: string,
  prompt: string,
  maxTokens: number,
  temperature: number,
): Promise<string> {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${groqKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: modelId,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: prompt },
      ],
      max_tokens: maxTokens,
      temperature,
    }),
  })
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 200)
    throw new Error(`Groq ${res.status}: ${detail}`)
  }
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  return json.choices?.[0]?.message?.content ?? ''
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return corsOptions()

  const groqKey = Deno.env.get('GROQ_API_KEY')
  if (!groqKey) return corsJson({ error: 'GROQ_API_KEY not configured on server' }, 500)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anon = Deno.env.get('SUPABASE_ANON_KEY')
  if (!supabaseUrl || !anon) return corsJson({ error: 'Server misconfigured' }, 500)

  const authHeader = req.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) return corsJson({ error: 'Unauthorized' }, 401)

  const userClient = createClient(supabaseUrl, anon, {
    global: { headers: { Authorization: authHeader } },
  })
  const {
    data: { user },
    error: userErr,
  } = await userClient.auth.getUser(authHeader.replace('Bearer ', ''))
  if (userErr || !user) return corsJson({ error: 'Invalid session' }, 401)

  if (req.method !== 'POST') return corsJson({ error: 'Method not allowed' }, 405)

  let body: {
    mode?: string
    questions?: Array<Record<string, unknown>>
    answers?: Array<Record<string, unknown>>
    items?: Array<Record<string, unknown>>
    question?: string
    previousQuestion?: string
    answer?: string
  }
  try {
    body = await req.json()
  } catch {
    return corsJson({ error: 'Invalid JSON body' }, 400)
  }

  const modelId =
    Deno.env.get('GROQ_FORM_MATCH_MODEL') ??
    Deno.env.get('GROQ_FORM_TAB_MODEL') ??
    'openai/gpt-oss-20b'

  try {
    if (body.mode === 'refine') {
      const question = clip(body.question, 800)
      const previousQuestion = clip(body.previousQuestion, 800)
      const answer = String(body.answer || '').trim().slice(0, 6000)
      if (!question || !answer) return corsJson({ text: '' })
      const prompt = [
        `Current question:\n${question}`,
        previousQuestion ? `Previous question:\n${previousQuestion}` : '',
        `Saved answer:\n${answer}`,
      ]
        .filter(Boolean)
        .join('\n\n')
      const text = sanitizeRefinedAnswer(
        await groqChat(groqKey, modelId, REFINE_SYSTEM, prompt, 1600, 0.2),
      )
      return corsJson({ text })
    }

    if (body.mode === 'judge-save') {
      const items = Array.isArray(body.items) ? body.items.slice(0, 32) : []
      if (items.length === 0) return corsJson({ decisions: [] })
      const raw = await groqChat(
        groqKey,
        modelId,
        JUDGE_SAVE_SYSTEM,
        judgeSavePrompt({ items }),
        1600,
        0,
      )
      return corsJson({ decisions: parseJudgeDecisions(raw, items.length) })
    }

    const questions = Array.isArray(body.questions) ? body.questions : []
    const answers = Array.isArray(body.answers) ? body.answers : []
    if (questions.length === 0 || answers.length === 0) return corsJson({ matches: [] })
    const raw = await groqChat(
      groqKey,
      modelId,
      MATCH_SYSTEM,
      matchPrompt({ questions, answers }),
      3200,
      0,
    )
    return corsJson({ matches: parseMatches(raw, questions.length, answers.length) })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Answer match failed'
    return corsJson({ error: msg }, 503)
  }
})
