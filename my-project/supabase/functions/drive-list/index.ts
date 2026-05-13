import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import { corsJson, corsOptions } from '../_shared/cors.ts'

serve(async (req) => {
  if (req.method === 'OPTIONS') return corsOptions()
  if (req.method !== 'POST') return corsJson({ error: 'Method not allowed' }, 405)

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const anon = Deno.env.get('SUPABASE_ANON_KEY')
    if (!supabaseUrl || !anon) {
      return corsJson({ error: 'Server misconfigured: missing Supabase env' }, 500)
    }

    const authHeader = req.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return corsJson({ error: 'Unauthorized' }, 401)
    }

    const jwt = authHeader.replace('Bearer ', '')
    const userClient = createClient(supabaseUrl, anon, {
      global: { headers: { Authorization: authHeader } },
    })
    const {
      data: { user },
      error: userErr,
    } = await userClient.auth.getUser(jwt)
    if (userErr || !user) return corsJson({ error: 'Invalid session' }, 401)

    let body: { access_token?: string } = {}
    try {
      const text = await req.text()
      if (text) body = JSON.parse(text) as { access_token?: string }
    } catch {
      return corsJson({ error: 'Invalid JSON body' }, 400)
    }
    const access_token = body.access_token
    if (!access_token) return corsJson({ error: 'Missing access_token' }, 400)

    const url = `https://www.googleapis.com/drive/v3/files?pageSize=25&orderBy=modifiedTime%20desc&fields=files(id,name,mimeType)`
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${access_token}` },
    })
    if (!res.ok) {
      const t = await res.text()
      return corsJson({ error: `Drive API: ${t}` }, 400)
    }
    const json = (await res.json()) as {
      files?: { id: string; name: string; mimeType?: string }[]
    }

    return corsJson({ files: json.files ?? [] })
  } catch (e) {
    console.error(e)
    return corsJson({ error: String(e) }, 500)
  }
})
