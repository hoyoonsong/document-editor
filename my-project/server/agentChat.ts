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

export type AgentChatRequestBody = {
  messages: UIMessage[]
  context?: AgentContextSnapshot
}

export async function runAgentChatStream(body: AgentChatRequestBody, apiKey: string) {
  const modelId = process.env.OPENAI_MODEL ?? 'gpt-4o-mini'
  const openai = createOpenAI({ apiKey })

  return streamText({
    model: openai(modelId),
    system: SYSTEM_PROMPT + formatContext(body.context),
    messages: await convertToModelMessages(body.messages),
    tools: tools as unknown as ToolSet,
    stopWhen: stepCountIs(12),
  })
}
