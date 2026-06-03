import { generateText } from 'ai'
import { createGroq } from '@ai-sdk/groq'
import type { SupabaseClient } from '@supabase/supabase-js'
import { autofillMonthlyLimit } from '../src/lib/aiUsageLimits'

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
  const t = text.trim()
  if (t.length <= MAX_COMPLETION_CHARS) return t
  const cut = t.slice(0, MAX_COMPLETION_CHARS)
  const lastSpace = cut.lastIndexOf(' ')
  return (lastSpace > 24 ? cut.slice(0, lastSpace) : cut).trim()
}

export type AutofillRequestBody = {
  documentId: string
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

function buildSystemPrompt(taskPrompt: string, samplesBlock: string): string {
  const samplesSection = samplesBlock.trim()
    ? samplesBlock
    : '(none — infer voice from the document prefix only)'

  return `You are an inline writing assistant. Continue the user's text at the cursor.

[TASK / QUESTION AT HAND]
${taskPrompt}

[WRITING STYLE SAMPLES]
${samplesSection}

Rules:
- Match the user's voice from the samples when available
- Stay aligned with the task/question above
- Output ONLY the continuation text — no quotes, labels, or markdown
- Stop at a natural sentence boundary (~50 words max)
- Do not repeat text already written in the prefix`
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
        .select('autofill_context_prompt, autofill_style_sample_id')
        .eq('id', body.documentId)
        .maybeSingle(),
      userClient
        .from('profiles')
        .select('subscription_tier')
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

  const samplesBlock = buildSamplesBlock(
    (sampleRows ?? []) as StyleSampleRow[],
    body.documentId,
    (docRow?.autofill_style_sample_id as string | null) ?? null,
  )
  const system = buildSystemPrompt(taskPrompt, samplesBlock)

  const suffix = body.suffix ? truncate(body.suffix, MAX_SUFFIX).trim() : ''
  const userPrompt = suffix
    ? `Continue after this text:\n\n${prefix}\n\n(Text after cursor for context: ${suffix})`
    : `Continue after this text:\n\n${prefix}`

  const groq = createGroq({ apiKey: groqApiKey })

  let completionText: string
  try {
    const result = await generateText({
      model: groq(modelId),
      system,
      prompt: userPrompt,
      maxOutputTokens: 80,
      temperature: 0.3,
    })
    completionText = result.text.trim()
    if (process.env.NODE_ENV !== 'production') {
      console.log(
        `[autofill] groq ${modelId} in≈${prefix.length + system.length} chars out=${completionText.length} chars`,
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

  const approxTokens = Math.max(
    1,
    Math.round((prefix.length + completionText.length + system.length) / 4),
  )

  if (completion) {
    await userClient.from('ai_usage_events').insert({
      user_id: userId,
      document_id: body.documentId,
      provider: 'groq',
      feature: 'autofill',
      approx_tokens: approxTokens,
    })
  }

  const usedAfter = completion ? quota.used_this_month + 1 : quota.used_this_month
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
