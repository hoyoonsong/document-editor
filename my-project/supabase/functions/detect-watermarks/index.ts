import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import { corsJson, corsOptions } from '../_shared/cors.ts'
import { detectProviderWatermarks } from '../_shared/detectWatermarks.ts'

serve(async (req) => {
  if (req.method === 'OPTIONS') return corsOptions()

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

  let body: { text?: string; documentId?: string }
  try {
    body = await req.json()
  } catch {
    return corsJson({ error: 'Invalid JSON body' }, 400)
  }

  if (typeof body.text !== 'string') {
    return corsJson({ error: 'text required' }, 400)
  }

  if (body.documentId && typeof body.documentId === 'string') {
    const { data: docRow, error: docErr } = await userClient
      .from('documents')
      .select('id')
      .eq('id', body.documentId)
      .maybeSingle()
    if (docErr || !docRow) {
      return corsJson({ error: 'Document not found' }, 404)
    }
  }

  try {
    const result = await detectProviderWatermarks(body.text, {
      anthropicKey: Deno.env.get('ANTHROPIC_WATERMARK_DETECT_KEY'),
      anthropicUrl: Deno.env.get('ANTHROPIC_WATERMARK_DETECT_URL'),
      openaiKey: Deno.env.get('OPENAI_WATERMARK_DETECT_KEY'),
      openaiUrl: Deno.env.get('OPENAI_WATERMARK_DETECT_URL'),
    })
    return corsJson(result)
  } catch (e) {
    return corsJson(
      {
        error: e instanceof Error ? e.message : 'Watermark detection failed',
      },
      500,
    )
  }
})
