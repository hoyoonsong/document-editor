import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import { corsJson, corsOptions } from '../_shared/cors.ts'

function sanitizeFormTabTitle(raw: string): string {
  let t = raw.replace(/\s+/g, ' ').trim()
  t = t.replace(/^["'`]+|["'`]+$/g, '')
  t = t.replace(/^(title|tab|name):\s*/i, '').trim()
  t = t.replace(/[.]+$/, '').trim()
  if (t.length > 80) {
    const cut = t.slice(0, 80)
    const sp = cut.lastIndexOf(' ')
    t = (sp > 20 ? cut.slice(0, sp) : cut).trim()
  }
  if (t.length < 2 || /^\d+$/.test(t)) return ''
  if (/^(div|span|textarea|page|untitled|form)$/i.test(t)) return ''
  return t
}

function formTabPrompt(context: Record<string, unknown>): string {
  const questions = Array.isArray(context.questions)
    ? context.questions.map((q) => String(q || '').trim()).filter(Boolean).slice(0, 12)
    : []
  return [
    `Site: ${String(context.hostname || '').slice(0, 120)}`,
    `Path: ${String(context.path || '').slice(0, 200)}`,
    `Browser title: ${String(context.documentTitle || '').slice(0, 200)}`,
    `Page heading: ${String(context.heading || '').slice(0, 200)}`,
    `Page text:\n${String(context.intro || '').slice(0, 1800)}`,
    questions.length
      ? `Questions:\n${questions.map((q) => `- ${String(q).slice(0, 240)}`).join('\n')}`
      : '',
    context.fallback ? `Current guess: ${String(context.fallback).slice(0, 120)}` : '',
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 3500)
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

  let body: { context?: Record<string, unknown> }
  try {
    body = await req.json()
  } catch {
    return corsJson({ error: 'Invalid JSON body' }, 400)
  }

  const context = body.context && typeof body.context === 'object' ? body.context : {}
  const prompt = formTabPrompt(context)
  if (prompt.replace(/\s+/g, '').length < 8) return corsJson({ title: null })

  const modelId = Deno.env.get('GROQ_FORM_TAB_MODEL') ?? 'openai/gpt-oss-20b'
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: modelId,
        messages: [
          {
            role: 'system',
            content:
              'You name a saved copy of one web form page. Return ONLY a short name, 2 to 8 words. Name the form, event, organization, or school this page belongs to. If the heading is a generic section, include what distinguishes this page, such as the school, company, or event. Do not use a URL, a numeric id, a field tag, or the website name by itself. No quotes, no trailing punctuation.',
          },
          { role: 'user', content: prompt },
        ],
        max_tokens: 256,
        temperature: 0.2,
      }),
    })
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 200)
      throw new Error(`Groq ${res.status}: ${detail}`)
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const title = sanitizeFormTabTitle(json.choices?.[0]?.message?.content ?? '')
    return corsJson({ title: title || null })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Form tab name failed'
    return corsJson({ error: msg }, 503)
  }
})
