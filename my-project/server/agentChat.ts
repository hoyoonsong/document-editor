import type { SupabaseClient } from '@supabase/supabase-js'
import {
  convertToModelMessages,
  stepCountIs,
  streamText,
  type ToolSet,
  type UIMessage,
} from 'ai'
import { createOpenAI } from '@ai-sdk/openai'
import { getAiSdkTools } from '@eigenpal/docx-editor-agents/ai-sdk/server'
import type { AgentContextSnapshot } from '@eigenpal/docx-editor-agents/react'

const tools = getAiSdkTools()

const SYSTEM_PROMPT = `You are a general-purpose writing assistant inside a document editor (similar to Cursor's agent). You help users think, draft, revise, and review their documents.

Capabilities (via tools):
- Read and search the document
- Add margin comments anchored to specific phrases
- Suggest tracked changes when the user wants edits applied in the doc
- Understand where the user's cursor/selection is via CONTEXT

Guidelines:
- Call read_document when you need structure or content you do not already have.
- Prefer short, actionable replies. Use tools instead of guessing document text.
- For comments, use add_comment with paraId and a short search phrase so markers land on the right words.
- Only use suggest_change when the user clearly wants text replaced in the document.
- Ask a clarifying question when the request is ambiguous.

You will receive a CONTEXT block with selection/page hints — use it when relevant.`

function formatContext(ctx: AgentContextSnapshot | undefined): string {
  if (!ctx) return ''
  const lines: string[] = []
  if (ctx.totalPages) lines.push(`Document has ${ctx.totalPages} page(s).`)
  if (ctx.currentPage) lines.push(`User is viewing page ${ctx.currentPage}.`)
  const sel = ctx.selection
  if (sel?.paraId) {
    if (sel.selectedText) {
      lines.push(`User selection: "${sel.selectedText}" in paragraph ${sel.paraId}.`)
    } else {
      lines.push(`User cursor is in paragraph ${sel.paraId}.`)
    }
  }
  return lines.length > 0 ? `\n\n[CONTEXT]\n${lines.join('\n')}` : ''
}

async function formatPersonalization(
  supabase: SupabaseClient,
  documentId?: string,
): Promise<string> {
  if (!documentId) return ''

  const { data: docRow } = await supabase
    .from('documents')
    .select('autofill_context_prompt, autofill_style_sample_id')
    .eq('id', documentId)
    .maybeSingle()

  const taskPrompt = docRow?.autofill_context_prompt?.trim() ?? ''
  const sampleId = docRow?.autofill_style_sample_id as string | null | undefined

  let sampleBlock = ''
  if (sampleId) {
    const { data: sampleRow } = await supabase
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

const LITE_SYSTEM_PROMPT = `You are a writing assistant inside a document editor. The user has reached their monthly AI tool allowance, so you cannot read or edit the document.

Help with general writing advice, brainstorming, and questions they paste into the chat. Be concise. If they need document-specific help, suggest upgrading their plan or pasting relevant excerpts.`

export type AgentChatRequestBody = {
  messages: UIMessage[]
  context?: AgentContextSnapshot
  withoutTools?: boolean
  documentId?: string
}

export async function runAgentChatStream(
  body: AgentChatRequestBody,
  apiKey: string,
  supabase?: SupabaseClient,
) {
  const modelId = process.env.OPENAI_MODEL ?? 'gpt-4o-mini'
  const openai = createOpenAI({ apiKey })
  const withoutTools = body.withoutTools === true

  const personalization =
    withoutTools || !supabase
      ? ''
      : await formatPersonalization(supabase, body.documentId)

  return streamText({
    model: openai(modelId),
    system: withoutTools
      ? LITE_SYSTEM_PROMPT
      : SYSTEM_PROMPT + formatContext(body.context) + personalization,
    messages: await convertToModelMessages(body.messages),
    ...(withoutTools
      ? {}
      : {
          tools: tools as unknown as ToolSet,
          stopWhen: stepCountIs(12),
        }),
  })
}
