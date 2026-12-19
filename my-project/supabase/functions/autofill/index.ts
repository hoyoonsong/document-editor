import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import { corsJson, corsOptions } from '../_shared/cors.ts'

const MAX_PREFIX = 1500
const MAX_SUFFIX = 200
const MAX_PROMPT = 2000
const MAX_SAMPLES = 8000
const MAX_SAMPLE_EXCERPT = 12000
const GENERIC_TASK_PROMPT =
  'Continue the draft naturally in the same voice and stay on topic.'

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

const MONTHLY_LIMITS: Record<string, number> = {
  free: 80,
  plus: 320,
  premium: 800,
  max: 2000,
  enterprise: 4000,
}

function canUseWritingStyleMemory(profile: {
  subscription_tier?: string | null
  organization_id?: string | null
} | null): boolean {
  if (profile?.organization_id) return true
  const tier = profile?.subscription_tier
  return tier === 'max' || tier === 'enterprise'
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return text.slice(0, max)
}

function formatSample(row: {
  title: string | null
  excerpt_text: string
  source: string
}): string {
  const label = row.title?.trim() || row.source
  const chunk = truncate(row.excerpt_text.trim(), MAX_SAMPLE_EXCERPT)
  if (!chunk) return ''
  return `[${label}]\n${chunk}`
}

function buildSamplesBlock(
  rows: Array<{
    id: string
    source: string
    title: string | null
    excerpt_text: string
    document_id: string | null
  }>,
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

/** Direct Groq HTTP call — avoids Deno/npm AI SDK bundling issues on Edge. */
async function groqComplete(
  apiKey: string,
  model: string,
  system: string,
  userPrompt: string,
): Promise<string> {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: 80,
      temperature: 0.3,
      reasoning_effort: 'low',
      reasoning_format: 'hidden',
    }),
  })
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300)
    throw new Error(`Groq ${res.status}: ${detail}`)
  }
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  return json.choices?.[0]?.message?.content?.trim() ?? ''
}

function currentQuestionFromPrefix(prefix: string): string {
  const lines = prefix
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length < 2) return ''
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

function continuationOnly(prefix: string, completion: string): string {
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

async function authenticate(req: Request) {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anon = Deno.env.get('SUPABASE_ANON_KEY')
  if (!supabaseUrl || !anon) {
    return { error: corsJson({ error: 'Server misconfigured' }, 500) }
  }
  const authHeader = req.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return { error: corsJson({ error: 'Unauthorized' }, 401) }
  }
  const userClient = createClient(supabaseUrl, anon, {
    global: { headers: { Authorization: authHeader } },
  })
  const {
    data: { user },
    error: userErr,
  } = await userClient.auth.getUser(authHeader.replace('Bearer ', ''))
  if (userErr || !user) {
    return { error: corsJson({ error: 'Invalid session' }, 401) }
  }
  return { userClient, userId: user.id }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return corsOptions()

  const groqKey = Deno.env.get('GROQ_API_KEY')
  if (!groqKey) {
    return corsJson({ error: 'GROQ_API_KEY not configured on server' }, 500)
  }

  const auth = await authenticate(req)
  if ('error' in auth && auth.error) return auth.error
  const { userClient, userId } = auth as {
    userClient: ReturnType<typeof createClient>
    userId: string
  }

  const url = new URL(req.url)

  if (req.method === 'GET' && url.searchParams.get('quota') === '1') {
    const { data, error } = await userClient.rpc('check_autofill_quota', {
      p_user_id: userId,
    })
    if (error) return corsJson({ error: error.message }, 500)
    const row = data?.[0] as {
      used_this_month: number
      monthly_limit: number
      remaining: number
    } | undefined
    if (!row) return corsJson({ error: 'quota check failed' }, 500)
    return corsJson({
      quota: {
        used: row.used_this_month,
        limit: row.monthly_limit,
        remaining: row.remaining,
      },
    })
  }

  if (req.method !== 'POST') {
    return corsJson({ error: 'Method not allowed' }, 405)
  }

  let body: {
    documentId?: string
    workspaceTabId?: string | null
    prefix?: string
    suffix?: string
  }
  try {
    body = await req.json()
  } catch {
    return corsJson({ error: 'Invalid JSON body' }, 400)
  }

  if (!body.documentId || typeof body.prefix !== 'string') {
    return corsJson({ error: 'documentId and prefix required' }, 400)
  }

  const prefix = truncate(body.prefix, MAX_PREFIX).trim()
  if (prefix.length < 10) {
    return corsJson({ error: 'prefix too short' }, 400)
  }

  const { data: quotaRows, error: quotaErr } = await userClient.rpc(
    'check_autofill_quota',
    { p_user_id: userId },
  )
  if (quotaErr) return corsJson({ error: quotaErr.message }, 500)
  const quota = quotaRows?.[0] as {
    allowed: boolean
    used_this_month: number
    monthly_limit: number
    remaining: number
  } | undefined
  if (!quota) return corsJson({ error: 'quota check failed' }, 500)

  const quotaPayload = {
    used: quota.used_this_month,
    limit: quota.monthly_limit,
    remaining: quota.remaining,
  }
  if (!quota.allowed) {
    return corsJson({ error: 'quota_exceeded', quota: quotaPayload }, 429)
  }

  const [{ data: docRow }, { data: profileRow }, { data: sampleRows }] =
    await Promise.all([
      userClient
        .from('documents')
        .select('title, autofill_context_prompt, autofill_style_sample_id')
        .eq('id', body.documentId)
        .maybeSingle(),
      userClient.from('profiles').select('subscription_tier, organization_id').eq('id', userId).maybeSingle(),
      userClient
        .from('writing_style_samples')
        .select('id, source, title, excerpt_text, document_id')
        .eq('user_id', userId)
        .order('created_at', { ascending: false }),
    ])

  const taskPrompt = truncate(
    docRow?.autofill_context_prompt?.trim() || GENERIC_TASK_PROMPT,
    MAX_PROMPT,
  )

  const samplesBlock = canUseWritingStyleMemory(profileRow)
    ? buildSamplesBlock(
        sampleRows ?? [],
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

  const modelId = Deno.env.get('GROQ_AUTOFILL_MODEL') ?? 'openai/gpt-oss-120b'

  let completionText: string
  try {
    completionText = continuationOnly(
      prefix,
      await groqComplete(groqKey, modelId, system, userPrompt),
    )
    console.log(
      `[autofill] groq ${modelId} in≈${prefix.length + system.length} chars out=${completionText.length} chars`,
    )
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Groq request failed'
    return corsJson({ error: msg, quota: quotaPayload }, 503)
  }

  const completion =
    completionText &&
    !prefix.endsWith(completionText) &&
    completionText.length > 0
      ? truncateCompletion(completionText)
      : null

  const tier = profileRow?.subscription_tier ?? 'free'
  const limit = quota.monthly_limit || MONTHLY_LIMITS[tier] || MONTHLY_LIMITS.free
  const usedAfter = quota.used_this_month

  return corsJson({
    completion,
    quota: {
      used: usedAfter,
      limit,
      remaining: Math.max(0, limit - usedAfter),
    },
  })
})
