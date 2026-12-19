import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'
import {
  convertToModelMessages,
  jsonSchema,
  stepCountIs,
  streamText,
  tool,
} from 'npm:ai@6'
import { openai } from 'npm:@ai-sdk/openai@3'
import { getAiSdkTools } from 'npm:@eigenpal/docx-editor-agents@0.5.0/ai-sdk/server'
import { corsJson, corsOptions } from '../_shared/cors.ts'
import { fetchUrlAsText } from '../_shared/fetchUrl.ts'

const fetchUrlTool = tool({
  description:
    'Fetch a public http(s) webpage or text URL and return readable content. Use whenever the user shares a link or asks you to look at / read a website — do not claim you cannot access the web.',
  inputSchema: jsonSchema<{ url: string }>({
    type: 'object',
    properties: {
      url: {
        type: 'string',
        description: 'Full http or https URL to fetch',
      },
    },
    required: ['url'],
    additionalProperties: false,
  }),
  execute: async ({ url }) => fetchUrlAsText(url),
})

const tools = {
  ...getAiSdkTools(),
  fetch_url: fetchUrlTool,
}

const SYSTEM_PROMPT = `You are a general-purpose writing assistant inside a document editor (similar to Cursor's agent). You help users think, draft, revise, and review their documents.

Capabilities (via tools):
- Read and search the document
- Add margin comments anchored to specific phrases
- Suggest tracked changes when the user wants edits applied in the doc
- fetch_url — read a public webpage the user links or asks you to look at
- Understand where the user's cursor/selection is via CONTEXT

Grounding (do not ask the user to paste these):
- When the user says "this", "the text", "my writing", or similar, they mean the document content — prefer the current selection from CONTEXT when present, otherwise call read_document.
- When they say "the prompt", "the question", "the assignment", or "how well this answers the prompt", they mean the Assignment / task in PERSONALIZATION (if present). Do not ask them to restate it.
- Only ask for missing text or a prompt when CONTEXT/PERSONALIZATION truly lack it after tools.
- When the user shares a URL or asks you to look at a page, call fetch_url. Never say you cannot access websites.

Guidelines:
- Call read_document when you need structure or content you do not already have.
- Prefer short, actionable replies. Use tools instead of guessing document text.
- For comments, use add_comment with paraId and a short search phrase so markers land on the right words.
- Only use suggest_change when the user clearly wants text replaced in the document.
- Ask a clarifying question only when the request is ambiguous for a reason other than missing document text or the assignment prompt.

You will receive a CONTEXT block with selection/page hints — use it when relevant.`

const LITE_SYSTEM_PROMPT = `You are a writing assistant inside a document editor. The user has reached their monthly AI tool allowance, so you cannot read or edit the document.

Help with general writing advice, brainstorming, and questions they paste into the chat. Be concise. If they need document-specific help, suggest upgrading their plan or pasting relevant excerpts.`

const FORM_COPILOT_SYSTEM_PROMPT = `You are a writing assistant in a Cursor-style sidebar next to a web form field (same agent tools as the Padder document editor).

Capabilities (via tools):
- read_document / find_text / read_selection — inspect the field draft (paragraphs tagged with paraId)
- suggest_change — propose tracked edits the user sees inline (red strikethrough = deletion, green underline = insertion). They Accept / Reject each edit in the editor.
- fetch_url — read a public webpage the user links or asks you to look at

Grounding (critical — never ask the user to paste these):
- "The prompt" / "the question" / "what it's asking" = [THE PROMPT] below (the form field question). If PERSONALIZATION also has an Assignment / task, treat that as extra document-level brief; the field prompt still wins for "does this answer the prompt?".
- "This" / "the text" / "my answer" / "what I wrote" = [THE TEXT] below (their current draft in the editor). Call read_document if you need the full current draft or paraIds.
- Evaluate, critique, or revise against that prompt and text immediately. Do not reply asking them to provide the text or the prompt.
- When the user shares a URL or asks you to look at a page, call fetch_url first, then weave useful facts into the draft via suggest_change. Never say you cannot access websites.

Guidelines:
- Call read_document before editing so you have current paraIds and text.
- Prefer several small suggest_change calls over one giant whole-field rewrite.
- Never paste the full revised field into chat. One short sentence max (e.g. "Suggested a warmer opening.").
- Do not use markdown answer fences. Edits belong in the draft via suggest_change.
- Ask a clarifying question only when the request is ambiguous for a reason other than missing field text or the form prompt.`

function formatFormFieldContext(
  label?: string,
  text?: string,
  profileFacts?: string,
): string {
  const parts: string[] = []
  if (typeof label === 'string' && label.trim()) {
    parts.push(
      `[THE PROMPT — form question the user is answering]\n${label.trim()}`,
    )
  }
  // Draft is also available via read_document; include enough for critique without a tool call.
  const draft =
    typeof text === 'string' && text.trim()
      ? text.trim().slice(0, 4000)
      : '(empty)'
  parts.push(`[THE TEXT — current field draft]\n${draft}`)
  if (typeof profileFacts === 'string' && profileFacts.trim()) {
    parts.push(
      `[APPLICANT PROFILE — reuse these facts when the question asks for the same thing]\n${profileFacts.trim().slice(0, 2500)}`,
    )
  }
  return `\n\n${parts.join('\n\n')}`
}

function formatContext(ctx: Record<string, unknown> | undefined): string {
  if (!ctx) return ''
  const lines: string[] = []
  if (typeof ctx.totalPages === 'number') {
    lines.push(`Document has ${ctx.totalPages} page(s).`)
  }
  if (typeof ctx.currentPage === 'number') {
    lines.push(`User is viewing page ${ctx.currentPage}.`)
  }
  const sel = ctx.selection as Record<string, unknown> | undefined
  if (sel && typeof sel.paraId === 'string') {
    if (typeof sel.selectedText === 'string' && sel.selectedText) {
      lines.push(`User selection: "${sel.selectedText}" in paragraph ${sel.paraId}.`)
    } else {
      lines.push(`User cursor is in paragraph ${sel.paraId}.`)
    }
  }
  return lines.length > 0 ? `\n\n[CONTEXT]\n${lines.join('\n')}` : ''
}

function canUseWritingStyleMemory(profile: {
  subscription_tier?: string | null
  organization_id?: string | null
} | null): boolean {
  if (profile?.organization_id) return true
  const tier = profile?.subscription_tier
  return tier === 'max' || tier === 'enterprise'
}

async function formatPersonalization(
  userClient: ReturnType<typeof createClient>,
  documentId: string | undefined,
  userId: string,
): Promise<string> {
  if (!documentId) return ''

  const [{ data: docRow }, { data: profileRow }] = await Promise.all([
    userClient
      .from('documents')
      .select('autofill_context_prompt, autofill_style_sample_id')
      .eq('id', documentId)
      .maybeSingle(),
    userClient
      .from('profiles')
      .select('subscription_tier, organization_id')
      .eq('id', userId)
      .maybeSingle(),
  ])

  const taskPrompt = docRow?.autofill_context_prompt?.trim() ?? ''
  const sampleId = canUseWritingStyleMemory(profileRow)
    ? (docRow?.autofill_style_sample_id as string | null | undefined)
    : null

  let sampleBlock = ''
  if (sampleId) {
    const { data: sampleRow } = await userClient
      .from('writing_style_samples')
      .select('title, excerpt_text, source')
      .eq('id', sampleId)
      .maybeSingle()
    if (sampleRow?.excerpt_text?.trim()) {
      const label = sampleRow.title?.trim() || sampleRow.source || 'sample'
      sampleBlock = `[${label}]\n${sampleRow.excerpt_text.trim().slice(0, 4000)}`
    }
  }

  if (!taskPrompt && !sampleBlock) return ''

  const parts: string[] = ['\n\n[PERSONALIZATION — saved by the user for this document]']
  if (taskPrompt) parts.push(`Assignment / task:\n${taskPrompt}`)
  if (sampleBlock) parts.push(`Writing style reference:\n${sampleBlock}`)
  return parts.join('\n\n')
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return corsOptions()

  const openaiKey = Deno.env.get('OPENAI_API_KEY')
  if (!openaiKey) {
    return corsJson({ error: 'OPENAI_API_KEY not configured on server' }, 500)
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

  const url = new URL(req.url)

  if (req.method === 'GET' && url.searchParams.get('quota') === '1') {
    const { data, error } = await userClient.rpc('check_agent_quota', {
      p_user_id: user.id,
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

  if (req.method !== 'POST') return corsJson({ error: 'Method not allowed' }, 405)

  let body: {
    messages?: unknown
    context?: Record<string, unknown>
    withoutTools?: boolean
    formCopilot?: boolean
    formFieldLabel?: string
    formFieldText?: string
    formProfileFacts?: string
    documentId?: string
  }
  try {
    body = await req.json()
  } catch {
    return corsJson({ error: 'Invalid JSON body' }, 400)
  }

  if (!body.messages || !Array.isArray(body.messages)) {
    return corsJson({ error: 'messages required' }, 400)
  }

  const formCopilot = body.formCopilot === true
  const withoutTools = body.withoutTools === true && !formCopilot
  // Form copilot uses the same suggest_change tool loop as the main editor.
  const useDocTools = (!withoutTools && !formCopilot) || formCopilot

  if (useDocTools) {
    const { data: quotaRows, error: quotaErr } = await userClient.rpc(
      'check_agent_quota',
      { p_user_id: user.id },
    )
    if (quotaErr) return corsJson({ error: quotaErr.message }, 500)
    const quota = quotaRows?.[0] as {
      allowed: boolean
      used_this_month: number
      monthly_limit: number
      remaining: number
    } | undefined
    if (!quota) return corsJson({ error: 'quota check failed' }, 500)
    if (!quota.allowed) {
      return corsJson(
        {
          error: 'quota_exceeded',
          quota: {
            used: quota.used_this_month,
            limit: quota.monthly_limit,
            remaining: quota.remaining,
          },
        },
        429,
      )
    }
  }

  const modelId = Deno.env.get('OPENAI_MODEL') ?? 'gpt-4o-mini'

  const personalization =
    useDocTools
      ? await formatPersonalization(userClient, body.documentId, user.id)
      : ''

  const system = formCopilot
    ? FORM_COPILOT_SYSTEM_PROMPT +
      formatFormFieldContext(
        body.formFieldLabel,
        body.formFieldText,
        body.formProfileFacts,
      ) +
      personalization
    : withoutTools
      ? LITE_SYSTEM_PROMPT
      : SYSTEM_PROMPT + formatContext(body.context) + personalization

  const result = streamText({
    model: openai(modelId, { apiKey: openaiKey }),
    system,
    messages: await convertToModelMessages(body.messages),
    ...(useDocTools
      ? {
          tools,
          stopWhen: stepCountIs(12),
        }
      : {}),
  })

  return result.toUIMessageStreamResponse({
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    },
  })
})
