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
  const t = text.trim()
  if (t.length <= MAX_COMPLETION_CHARS) return t
  const cut = t.slice(0, MAX_COMPLETION_CHARS)
  const lastSpace = cut.lastIndexOf(' ')
  return (lastSpace > 24 ? cut.slice(0, lastSpace) : cut).trim()
}

const MONTHLY_LIMITS: Record<string, number> = {
  free: 200,
  premium: 1000,
  enterprise: 2000,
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

  let body: { documentId?: string; prefix?: string; suffix?: string }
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
        .select('autofill_context_prompt, autofill_style_sample_id')
        .eq('id', body.documentId)
        .maybeSingle(),
      userClient.from('profiles').select('subscription_tier').eq('id', userId).maybeSingle(),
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

  const samplesBlock = buildSamplesBlock(
    sampleRows ?? [],
    body.documentId,
    (docRow?.autofill_style_sample_id as string | null) ?? null,
  )
  const system = buildSystemPrompt(taskPrompt, samplesBlock)
  const suffix = body.suffix ? truncate(body.suffix, MAX_SUFFIX).trim() : ''
  const userPrompt = suffix
    ? `Continue after this text:\n\n${prefix}\n\n(Text after cursor for context: ${suffix})`
    : `Continue after this text:\n\n${prefix}`

  const modelId = Deno.env.get('GROQ_AUTOFILL_MODEL') ?? 'llama-3.3-70b-versatile'

  let completionText: string
  try {
    completionText = await groqComplete(groqKey, modelId, system, userPrompt)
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

  if (completion) {
    const approxTokens = Math.max(
      1,
      Math.round((prefix.length + completionText.length + system.length) / 4),
    )
    await userClient.from('ai_usage_events').insert({
      user_id: userId,
      document_id: body.documentId,
      provider: 'groq',
      feature: 'autofill',
      approx_tokens: approxTokens,
    })
  }

  const tier = profileRow?.subscription_tier ?? 'free'
  const limit = quota.monthly_limit || MONTHLY_LIMITS[tier] || MONTHLY_LIMITS.free
  const usedAfter = completion ? quota.used_this_month + 1 : quota.used_this_month

  return corsJson({
    completion,
    quota: {
      used: usedAfter,
      limit,
      remaining: Math.max(0, limit - usedAfter),
    },
  })
})
