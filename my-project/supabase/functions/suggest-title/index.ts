import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import { corsJson, corsOptions } from '../_shared/cors.ts'

const MAX_EXCERPT = 2500

function sanitizeSuggestedTitle(raw: string): string {
  let t = raw.trim().replace(/^["'`]+|["'`]+$/g, '')
  t = t.replace(/^title:\s*/i, '').trim()
  if (t.length > 80) {
    const cut = t.slice(0, 80)
    const sp = cut.lastIndexOf(' ')
    t = (sp > 20 ? cut.slice(0, sp) : cut).trim()
  }
  return t.replace(/\.docx$/i, '')
}

async function groqSuggestTitle(apiKey: string, excerpt: string): Promise<string | null> {
  const sample = excerpt.replace(/\s+/g, ' ').trim().slice(0, MAX_EXCERPT)
  if (sample.length < 40) return null

  const modelId = Deno.env.get('GROQ_AUTOFILL_MODEL') ?? 'openai/gpt-oss-120b'
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: modelId,
      messages: [
        {
          role: 'system',
          content:
            'You name documents. Given a writing excerpt, return ONLY a short, specific title (3–8 words). No quotes, no punctuation at the end.',
        },
        { role: 'user', content: `Excerpt:\n\n${sample}` },
      ],
      max_tokens: 80,
      temperature: 0.4,
      reasoning_effort: 'low',
      reasoning_format: 'hidden',
    }),
  })
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 200)
    throw new Error(`Groq ${res.status}: ${detail}`)
  }
  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const title = sanitizeSuggestedTitle(json.choices?.[0]?.message?.content ?? '')
  return title.length >= 3 ? title : null
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return corsOptions()

  const groqKey = Deno.env.get('GROQ_API_KEY')
  if (!groqKey) {
    return corsJson({ error: 'GROQ_API_KEY not configured on server' }, 500)
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anon = Deno.env.get('SUPABASE_ANON_KEY')
  if (!supabaseUrl || !anon) {
    return corsJson({ error: 'Server misconfigured' }, 500)
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return corsJson({ error: 'Unauthorized' }, 401)
  }

  const userClient = createClient(supabaseUrl, anon, {
    global: { headers: { Authorization: authHeader } },
  })
  const {
    data: { user },
    error: userErr,
  } = await userClient.auth.getUser(authHeader.replace('Bearer ', ''))
  if (userErr || !user) return corsJson({ error: 'Invalid session' }, 401)

  if (req.method !== 'POST') {
    return corsJson({ error: 'Method not allowed' }, 405)
  }

  let body: { documentId?: string; excerpt?: string }
  try {
    body = await req.json()
  } catch {
    return corsJson({ error: 'Invalid JSON body' }, 400)
  }

  if (!body.documentId || typeof body.excerpt !== 'string') {
    return corsJson({ error: 'documentId and excerpt required' }, 400)
  }

  const { data: docRow } = await userClient
    .from('documents')
    .select('title')
    .eq('id', body.documentId)
    .maybeSingle()

  const current = (docRow?.title ?? '').trim().replace(/\.docx$/i, '')
  if (
    current &&
    current.toLowerCase() !== 'untitled document' &&
    current.toLowerCase() !== 'untitled'
  ) {
    return corsJson({ title: null, skipped: 'already_named' })
  }

  try {
    const title = await groqSuggestTitle(groqKey, body.excerpt)
    return corsJson({ title })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Title suggestion failed'
    return corsJson({ error: msg }, 503)
  }
})
