import type { AgentMessage, AgentToolCall } from '@eigenpal/docx-js-editor'
import type { Json } from '../types/database'
import { supabase } from './supabaseClient'

export type StoredAgentMessage = {
  id: string
  document_id: string
  user_id: string
  session_id: string
  role: 'user' | 'assistant'
  content: string
  tool_calls: AgentToolCall[] | null
  model: string | null
  workspace_tab_id: string | null
  created_at: string
}

/** UI message shape for seeding useChat after loading history. */
export type AgentUiMessage = {
  id: string
  role: 'user' | 'assistant'
  parts: Array<Record<string, unknown>>
}

export function newAgentSessionId(): string {
  return crypto.randomUUID()
}

export type AgentSessionSummary = {
  sessionId: string
  title: string
  updatedAt: string
}

/** Group stored rows into sessions (newest session first). */
export function listAgentSessions(rows: StoredAgentMessage[]): AgentSessionSummary[] {
  const bySession = new Map<string, StoredAgentMessage[]>()
  for (const row of rows) {
    const list = bySession.get(row.session_id) ?? []
    list.push(row)
    bySession.set(row.session_id, list)
  }

  const summaries: AgentSessionSummary[] = []
  for (const [sessionId, turns] of bySession) {
    const firstUser = turns.find((t) => t.role === 'user')
    const title = (firstUser?.content ?? 'Chat').trim().slice(0, 48) || 'Chat'
    const updatedAt = turns[turns.length - 1]?.created_at ?? turns[0]?.created_at ?? ''
    summaries.push({ sessionId, title, updatedAt })
  }

  return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** Append in-flight useChat messages without duplicating the last persisted user turn. */
export function appendInFlightToLog(
  log: AgentMessage[],
  inFlight: AgentMessage[],
): AgentMessage[] {
  const known = new Set(log.map((m) => m.id))
  let tail = inFlight.filter((m) => !known.has(m.id))

  const last = log[log.length - 1]
  if (
    last?.role === 'user' &&
    tail[0]?.role === 'user' &&
    last.text.trim() === tail[0].text.trim()
  ) {
    tail = tail.slice(1)
  }

  const tailUsers = tail.filter((m) => m.role === 'user')
  const tailAssistants = tail.filter((m) => m.role === 'assistant')
  const mergedAssistant = mergeAssistantTurnMessages(tailAssistants)
  const merged: AgentMessage[] = [...tailUsers]
  if (mergedAssistant) merged.push(mergedAssistant)
  return [...log, ...merged]
}

/** Merge assistant steps from one user turn into a single chat bubble. */
export function mergeAssistantTurnMessages(messages: AgentMessage[]): AgentMessage | null {
  const assistants = messages.filter((m) => m.role === 'assistant')
  if (assistants.length === 0) return null

  const toolCalls = assistants.flatMap((m) => m.toolCalls ?? [])
  const textParts = assistants.map((m) => m.text.trim()).filter(Boolean)
  const text = textParts[textParts.length - 1] ?? ''

  return {
    id: assistants[assistants.length - 1]!.id,
    role: 'assistant',
    text,
    toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
    status: 'done',
  }
}

/** Avoid storing full document text in tool result blobs. */
export function toolCallsForStorage(
  toolCalls?: AgentToolCall[],
): AgentToolCall[] | undefined {
  if (!toolCalls?.length) return undefined
  return toolCalls.map((tc) => {
    if (
      tc.name === 'read_document' &&
      typeof tc.result === 'string' &&
      tc.result.length > 200
    ) {
      return { ...tc, result: '[document read]' }
    }
    return tc
  })
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function persistAgentMessage(args: {
  messageId?: string
  documentId: string
  userId: string
  sessionId: string
  role: 'user' | 'assistant'
  content: string
  toolCalls?: AgentToolCall[]
  model?: string
  workspaceTabId?: string | null
  countTowardQuota?: boolean
}): Promise<{ ok: boolean; error?: string; id?: string; usageError?: string }> {
  const rowId =
    args.messageId && UUID_RE.test(args.messageId) ? args.messageId : crypto.randomUUID()

  const { error } = await supabase.from('document_agent_messages').upsert(
    {
      id: rowId,
      document_id: args.documentId,
      user_id: args.userId,
      session_id: args.sessionId,
      role: args.role,
      content: args.content,
      tool_calls: (args.toolCalls?.length ? args.toolCalls : null) as Json | null,
      model: args.model ?? null,
      workspace_tab_id: args.workspaceTabId ?? null,
    },
    { onConflict: 'id' },
  )

  if (error) {
    console.warn('document_agent_messages:', error.message)
    return { ok: false, error: error.message }
  }

  if (args.role === 'assistant' && args.countTowardQuota !== false) {
    const approxTokens = Math.max(
      1,
      Math.round(
        (args.content.length + JSON.stringify(args.toolCalls ?? []).length) / 4,
      ),
    )
    const { error: usageErr } = await supabase.from('ai_usage_events').insert({
      user_id: args.userId,
      document_id: args.documentId,
      provider: 'openai',
      feature: 'agent',
      approx_tokens: approxTokens,
      workspace_tab_id: args.workspaceTabId ?? null,
    })
    if (usageErr) {
      console.warn('[agent] usage insert:', usageErr.message)
      return { ok: true, id: rowId, usageError: usageErr.message }
    }
  }

  return { ok: true, id: rowId }
}

export async function loadDocumentAgentMessages(
  documentId: string,
  userId?: string,
  limit = 200,
): Promise<StoredAgentMessage[]> {
  let query = supabase
    .from('document_agent_messages')
    .select(
      'id,document_id,user_id,session_id,role,content,tool_calls,model,workspace_tab_id,created_at',
    )
    .eq('document_id', documentId)
    .order('created_at', { ascending: true })
    .limit(limit)

  if (userId) {
    query = query.eq('user_id', userId)
  }

  const { data, error } = await query

  if (error) {
    console.warn('loadDocumentAgentMessages:', error.message)
    return []
  }

  return (data ?? []).map((row) => ({
    ...row,
    role: row.role as 'user' | 'assistant',
    tool_calls: parseToolCalls(row.tool_calls),
    workspace_tab_id:
      typeof row.workspace_tab_id === 'string' ? row.workspace_tab_id : null,
  }))
}

function parseToolCalls(raw: Json | null): AgentToolCall[] | null {
  if (!raw || !Array.isArray(raw)) return null
  const out: AgentToolCall[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    if (typeof o.id !== 'string' || typeof o.name !== 'string') continue
    out.push({
      id: o.id,
      name: o.name,
      input: o.input,
      result: typeof o.result === 'string' ? o.result : undefined,
      error: typeof o.error === 'string' ? o.error : undefined,
      status:
        o.status === 'running' || o.status === 'done' || o.status === 'error'
          ? o.status
          : 'done',
    })
  }
  return out.length > 0 ? out : null
}

export function agentMessagesToChatLog(rows: StoredAgentMessage[]): AgentMessage[] {
  return rows.map((row) => ({
    id: row.id,
    role: row.role,
    text: row.content,
    toolCalls: row.tool_calls ?? undefined,
    status: 'done' as const,
  }))
}

/** Convert stored rows into AI SDK UI messages (text + tool parts). */
export function storedRowsToUiMessages(rows: StoredAgentMessage[]): AgentUiMessage[] {
  return rows.map((row) => {
    const parts: Array<Record<string, unknown>> = []

    if (row.tool_calls?.length) {
      for (const tc of row.tool_calls) {
        parts.push({
          type: `tool-${tc.name}`,
          toolCallId: tc.id,
          state: tc.error ? 'output-error' : 'output-available',
          input: tc.input,
          output: tc.result ?? tc.error,
          errorText: tc.error,
        })
      }
    }

    if (row.content.trim()) {
      parts.push({ type: 'text', text: row.content })
    }

    if (parts.length === 0) {
      parts.push({ type: 'text', text: '' })
    }

    return {
      id: row.id,
      role: row.role,
      parts,
    }
  })
}
