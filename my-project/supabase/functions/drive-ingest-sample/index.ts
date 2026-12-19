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

    const { data: profileRow } = await userClient
      .from('profiles')
      .select('subscription_tier, organization_id')
      .eq('id', user.id)
      .maybeSingle()
    const tier = profileRow?.subscription_tier
    const entitled =
      Boolean(profileRow?.organization_id) ||
      tier === 'max' ||
      tier === 'enterprise'
    if (!entitled) {
      return corsJson({ error: 'Writing-style memory is on Max.' }, 403)
    }

    let body: {
      access_token?: string
      file_ids?: string[]
      max_excerpt_chars?: number
    } = {}
    try {
      const text = await req.text()
      if (text) body = JSON.parse(text) as typeof body
    } catch {
      return corsJson({ error: 'Invalid JSON body' }, 400)
    }
    const access_token = body.access_token
    const fileIds = body.file_ids ?? []
    const maxChars = Math.min(body.max_excerpt_chars ?? 12000, 50000)

    if (!access_token || fileIds.length === 0) {
      return corsJson({ error: 'access_token and file_ids required' }, 400)
    }

    let inserted = 0

    for (const fileId of fileIds.slice(0, 10)) {
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${fileId}?fields=id,name,mimeType`,
        { headers: { Authorization: `Bearer ${access_token}` } },
      )
      if (!metaRes.ok) continue
      const meta = (await metaRes.json()) as {
        id: string
        name?: string
        mimeType?: string
      }

      let text = ''
      if (meta.mimeType === 'application/vnd.google-apps.document') {
        const exportUrl = `https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=text/plain`
        const ex = await fetch(exportUrl, {
          headers: { Authorization: `Bearer ${access_token}` },
        })
        if (ex.ok) text = await ex.text()
      } else {
        const dl = await fetch(
          `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
          { headers: { Authorization: `Bearer ${access_token}` } },
        )
        if (dl.ok) text = await dl.text()
      }

      const excerpt = text.slice(0, maxChars)
      if (!excerpt.trim()) continue

      const { error } = await userClient.from('writing_style_samples').insert({
        user_id: user.id,
        source: 'google_drive',
        drive_file_id: meta.id,
        mime_type: meta.mimeType ?? null,
        title: meta.name ?? null,
        excerpt_text: excerpt,
        total_chars: excerpt.length,
      })
      if (!error) inserted += 1
    }

    return corsJson({ inserted })
  } catch (e) {
    console.error(e)
    return corsJson({ error: String(e) }, 500)
  }
})
