import { generateText } from 'ai'
import { createGroq } from '@ai-sdk/groq'
import type { SupabaseClient } from '@supabase/supabase-js'
import { autofillMonthlyLimit } from '../src/lib/aiUsageLimits'
import { canUseWritingStyleMemory } from '../src/lib/planFeatures'

const MAX_PREFIX = 1500
const MAX_SUFFIX = 200
const MAX_PROMPT = 2000
const MAX_SAMPLES = 8000
const MAX_SAMPLE_EXCERPT = 12000
const GENERIC_TASK_PROMPT =
  'Continue the draft naturally in the same voice and stay on topic.'

/** Keep ghost text on one visual line when possible. */
const MAX_COMPLETION_CHARS = 80

function truncateCompletion(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ')
  const sentence = t.match(/^(.+?[.!?])(?:\s|$)/)
  const snippet = sentence && sentence[1].length <= MAX_COMPLETION_CHARS ? sentence[1] : t
  if (snippet.length <= MAX_COMPLETION_CHARS) return snippet.trim()
  const cut = snippet.slice(0, MAX_COMPLETION_CHARS)
  const lastSpace = cut.lastIndexOf(' ')
  return (lastSpace > 24 ? cut.slice(0, lastSpace) : cut).trim()
}

/** Drop a repeated prefix so ghost text is only the continuation. */
export function continuationOnly(prefix: string, completion: string): string {
  let text = completion.trim().replace(/^["'`]+|["'`]+$/g, '').trim()
  const full = prefix.trim()
  if (full && text.toLowerCase().startsWith(full.toLowerCase())) {
    text = text.slice(full.length).replace(/^\s+/, '')
  } else {
    const lastLine = full.split('\n').pop()?.trim() ?? ''
    if (lastLine.length >= 12 && text.toLowerCase().startsWith(lastLine.toLowerCase())) {
      text = text.slice(lastLine.length).replace(/^\s+/, '')
    }
  }
  return text
}

export type AutofillRequestBody = {
  documentId: string
  workspaceTabId?: string | null
  prefix: string
  suffix?: string
}

export type AutofillResponseBody = {
  completion: string | null
  quota: {
    used: number
    limit: number
    remaining: number
  }
}

type StyleSampleRow = {
  id: string
  source: string
  title: string | null
  excerpt_text: string
  document_id: string | null
}

type QuotaRow = {
  allowed: boolean
  used_this_month: number
  monthly_limit: number
  remaining: number
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return text.slice(0, max)
}

function formatSample(row: StyleSampleRow): string {
  const label = row.title?.trim() || row.source
  const chunk = truncate(row.excerpt_text.trim(), MAX_SAMPLE_EXCERPT)
  if (!chunk) return ''
  return `[${label}]\n${chunk}`
}

function buildSamplesBlock(
  rows: StyleSampleRow[],
  documentId: string,
  activeSampleId: string | null,
): string {
  if (activeSampleId) {
    const active = rows.find((r) => r.id === activeSampleId)
    if (active) return formatSample(active)
  }

  const forDoc = rows.filter(
    (r) => r.source === 'document' && r.document_id === documentId,
  )
  const manual = rows.filter((r) => r.source === 'manual')
  const drive = rows.filter((r) => r.source === 'google_drive')
  const ordered = [...forDoc, ...manual, ...drive]

  const parts: string[] = []
  let total = 0
  for (const row of ordered) {
    const block = formatSample(row)
    if (!block) continue
    if (total + block.length > MAX_SAMPLES) break
    parts.push(block)
    total += block.length
  }
  return parts.join('\n\n')
}

function currentQuestionFromPrefix(prefix: string): string {
  const lines = prefix
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length < 2) return ''

  // The last line is the answer being typed. Prefer the nearest question above it.
  for (let i = lines.length - 2; i >= 0; i--) {
    const line = lines[i]!
    if (line.endsWith('?')) return line
  }
  for (let i = lines.length - 2; i >= 0; i--) {
    const line = lines[i]!
    if ((line.endsWith('.') || line.endsWith(':')) && line.length <= 140) return line
    if (line.length <= 90 && !line.includes(',')) return line
  }
  return ''
}

function currentParagraphSuffix(suffix: string): string {
  return suffix.split('\n')[0]?.trim() ?? ''
}

function buildSystemPrompt(
  taskPrompt: string,
  samplesBlock: string,
  documentTitle: string,
  currentQuestion: string,
): string {
  const samplesSection = samplesBlock.trim()
    ? samplesBlock
    : '(none — infer voice from the document prefix only)'
  const questionSection = currentQuestion.trim() || '(infer the current question from the document prefix)'
  const titleSection = documentTitle.trim() || '(untitled document)'

  return `You are an inline writing assistant. Continue the user's text at the cursor.

[DOCUMENT TITLE]
${titleSection}

[CURRENT QUESTION]
${questionSection}

[TASK / QUESTION AT HAND]
${taskPrompt}

[WRITING STYLE SAMPLES]
${samplesSection}

Rules:
- Continue only the current answer to the current question
- Use facts already written in the document, including the user's background and earlier answers
- Stay consistent with what the user already typed; do not change the subject
- Do not answer later questions or jump to the next field
- Match the user's voice from the samples when available
- Stay aligned with the task/question above
- Output ONLY the continuation text — no quotes, labels, or markdown
- Suggest only the next short snippet: a brief phrase or one short clause
- Keep it to about 8–12 words, one line, never a paragraph
- Stop at a natural pause or sentence boundary
- Do not repeat text already written in the prefix
- Start with the next words after the cursor, never the whole prefix again`
}

export async function runAutofillCompletion(
  body: AutofillRequestBody,
  userClient: SupabaseClient,
  userId: string,
  groqApiKey: string,
  modelId: string,
): Promise<
  | { ok: true; data: AutofillResponseBody }
  | { ok: false; status: number; error: string; quota?: AutofillResponseBody['quota'] }
> {
  const prefix = truncate(body.prefix ?? '', MAX_PREFIX).trim()
  if (prefix.length < 10) {
    return { ok: false, status: 400, error: 'prefix too short' }
  }

  const { data: quotaRows, error: quotaErr } = await userClient.rpc(
    'check_autofill_quota',
    { p_user_id: userId },
  )
  if (quotaErr) {
    return { ok: false, status: 500, error: quotaErr.message }
  }
  const quota = (quotaRows as QuotaRow[] | null)?.[0]
  if (!quota) {
    return { ok: false, status: 500, error: 'quota check failed' }
  }
  const quotaPayload = {
    used: quota.used_this_month,
    limit: quota.monthly_limit,
    remaining: quota.remaining,
  }
  if (!quota.allowed) {
    return {
      ok: false,
      status: 429,
      error: 'quota_exceeded',
      quota: quotaPayload,
    }
  }

  const [{ data: docRow }, { data: profileRow }, { data: sampleRows }] =
    await Promise.all([
      userClient
        .from('documents')
        .select('title, autofill_context_prompt, autofill_style_sample_id')
        .eq('id', body.documentId)
        .maybeSingle(),
      userClient
        .from('profiles')
        .select('subscription_tier, organization_id')
        .eq('id', userId)
        .maybeSingle(),
      userClient
        .from('writing_style_samples')
        .select('id, source, title, excerpt_text, document_id')
        .eq('user_id', userId)
        .order('created_at', { ascending: false }),
    ])

  const taskPrompt = truncate(
    (docRow?.autofill_context_prompt?.trim() || GENERIC_TASK_PROMPT) as string,
    MAX_PROMPT,
  )

  const samplesBlock = canUseWritingStyleMemory({
    tier: profileRow?.subscription_tier,
    organizationId: profileRow?.organization_id,
  })
    ? buildSamplesBlock(
        (sampleRows ?? []) as StyleSampleRow[],
        body.documentId,
        (docRow?.autofill_style_sample_id as string | null) ?? null,
      )
    : ''
  const currentQuestion = currentQuestionFromPrefix(prefix)
  const system = buildSystemPrompt(
    taskPrompt,
    samplesBlock,
    (docRow?.title as string | null) ?? '',
    currentQuestion,
  )

  const suffix = body.suffix
    ? truncate(currentParagraphSuffix(body.suffix), MAX_SUFFIX)
    : ''
  const userPrompt = suffix
    ? `Continue the current answer after this text:\n\n${prefix}\n\n(Text after cursor in this same answer: ${suffix})`
    : `Continue the current answer after this text:\n\n${prefix}`

  const groq = createGroq({ apiKey: groqApiKey })

  let completionText: string
  try {
    const result = await generateText({
      model: groq(modelId),
      system,
      prompt: userPrompt,
      maxOutputTokens: 80,
      temperature: 0.3,
      providerOptions: {
        groq: {
          reasoningEffort: 'low',
          reasoningFormat: 'hidden',
        },
      },
    })
    completionText = continuationOnly(prefix, result.text)
    if (process.env.NODE_ENV !== 'production') {
      console.log(
        `[autofill] groq ${modelId} in≈${prefix.length + system.length} chars out=${completionText.length} chars snippet=${truncateCompletion(completionText).length}`,
      )
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Groq request failed'
    return { ok: false, status: 503, error: msg, quota: quotaPayload }
  }

  const completion =
    completionText &&
    !prefix.endsWith(completionText) &&
    completionText.length > 0
      ? truncateCompletion(completionText)
      : null

  const usedAfter = quota.used_this_month
  const limit = quota.monthly_limit || autofillMonthlyLimit(profileRow?.subscription_tier)

  return {
    ok: true,
    data: {
      completion,
      quota: {
        used: usedAfter,
        limit,
        remaining: Math.max(0, limit - usedAfter),
      },
    },
  }
}

export async function fetchAutofillQuota(
  userClient: SupabaseClient,
  userId: string,
): Promise<AutofillResponseBody['quota'] | null> {
  const { data, error } = await userClient.rpc('check_autofill_quota', {
    p_user_id: userId,
  })
  if (error || !data?.[0]) return null
  const row = data[0] as QuotaRow
  return {
    used: row.used_this_month,
    limit: row.monthly_limit,
    remaining: row.remaining,
  }
}
