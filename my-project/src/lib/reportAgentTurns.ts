import type { AgentToolCall } from '@eigenpal/docx-js-editor'
import type { Json } from '../types/database'
import type { DocTab } from '../components/DocumentTabsSidebar'
import { extractReportParagraphs } from '../reportBodyModel'
import type { StoredAgentMessage } from './agentInteractions'
import { isReportVisibleAgentTool } from './reportAgentText'

export type ReportConversationTurn = {
  id: string
  user: StoredAgentMessage
  toolCalls: AgentToolCall[]
  assistantText: string
  createdAt: string
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null
}

export function parseSuggestChangeInput(
  input: unknown,
): { paraId: string; search: string; replaceWith: string } | null {
  const o = asRecord(input)
  if (!o || typeof o.paraId !== 'string') return null
  return {
    paraId: o.paraId,
    search: typeof o.search === 'string' ? o.search : '',
    replaceWith: typeof o.replaceWith === 'string' ? o.replaceWith : '',
  }
}

export function parseAddCommentInput(
  input: unknown,
): { paraId: string; text: string; search?: string } | null {
  const o = asRecord(input)
  if (!o || typeof o.paraId !== 'string' || typeof o.text !== 'string') return null
  return {
    paraId: o.paraId,
    text: o.text,
    search: typeof o.search === 'string' ? o.search : undefined,
  }
}

/** Group stored rows into user → assistant turns (merged tool calls per turn). */
export function groupReportConversationTurns(
  rows: StoredAgentMessage[],
): ReportConversationTurn[] {
  const turns: ReportConversationTurn[] = []
  let pendingUser: StoredAgentMessage | null = null
  let assistantRows: StoredAgentMessage[] = []

  const flush = () => {
    if (!pendingUser) return
    const toolCalls = assistantRows
      .flatMap((r) => r.tool_calls ?? [])
      .filter((tc) => isReportVisibleAgentTool(tc.name))
    const textParts = assistantRows
      .map((r) => r.content.trim())
      .filter(Boolean)
    turns.push({
      id: pendingUser.id,
      user: pendingUser,
      toolCalls,
      assistantText: textParts[textParts.length - 1] ?? '',
      createdAt: pendingUser.created_at,
    })
    pendingUser = null
    assistantRows = []
  }

  for (const row of rows) {
    if (row.role === 'user') {
      flush()
      pendingUser = row
      continue
    }
    if (pendingUser) assistantRows.push(row)
  }
  flush()
  return turns
}

export type SuggestChangeMode = 'replacement' | 'deletion' | 'insertion'

export function suggestChangeMode(
  search: string,
  replaceWith: string,
): SuggestChangeMode {
  if (!search) return 'insertion'
  if (!replaceWith) return 'deletion'
  return 'replacement'
}

/** Map stable paragraph ids to plain text for report diff context. */
export function paragraphTextById(docBodyJson: Json | null): Map<string, string> {
  const map = new Map<string, string>()
  for (const para of extractReportParagraphs(docBodyJson)) {
    if (!para.paraId) continue
    const text = para.pieces.map((piece) => piece.text).join('')
    map.set(para.paraId, text)
  }
  return map
}

function paraIdsFromToolCalls(toolCalls: AgentToolCall[]): string[] {
  const ids: string[] = []
  for (const tc of toolCalls) {
    const change = parseSuggestChangeInput(tc.input)
    if (change) {
      ids.push(change.paraId)
      continue
    }
    const comment = parseAddCommentInput(tc.input)
    if (comment) ids.push(comment.paraId)
  }
  return ids
}

function modeValue(values: string[]): string | null {
  if (values.length === 0) return null
  const counts = new Map<string, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  let best = values[0]
  let bestCount = 0
  for (const [v, c] of counts) {
    if (c > bestCount) {
      best = v
      bestCount = c
    }
  }
  return best
}

/** Map paragraph ids across all workspace tabs to their tab id. */
export function buildParaIdToTabIdMap(args: {
  documentTabs: DocTab[]
  tabBodies: Record<string, Json | null>
  docBodyJson: Json | null
  workspaceActiveTabId: string | null
}): Map<string, string> {
  const map = new Map<string, string>()
  const primaryTabId =
    args.workspaceActiveTabId ?? args.documentTabs[0]?.id ?? null

  for (const tab of args.documentTabs) {
    let body = args.tabBodies[tab.id]
    if (body == null) {
      const usesDocBody =
        args.documentTabs.length === 1 || tab.id === primaryTabId
      if (usesDocBody) body = args.docBodyJson
    }
    if (body == null) continue
    for (const para of extractReportParagraphs(body)) {
      if (para.paraId) map.set(para.paraId, tab.id)
    }
  }
  return map
}

/** Best-effort tab for a chat session (stored tab id, then paraId votes). */
export function resolveSessionTabId(
  rows: StoredAgentMessage[],
  paraToTab: Map<string, string>,
  fallbackTabId: string,
): string {
  const stored = rows
    .map((r) => r.workspace_tab_id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0)
  const storedMode = modeValue(stored)
  if (storedMode) return storedMode

  const paraIds = rows.flatMap((r) => paraIdsFromToolCalls(r.tool_calls ?? []))
  const votes = new Map<string, number>()
  for (const paraId of paraIds) {
    const tabId = paraToTab.get(paraId)
    if (tabId) votes.set(tabId, (votes.get(tabId) ?? 0) + 1)
  }
  if (votes.size > 0) {
    let bestTab = fallbackTabId
    let bestCount = 0
    for (const [tabId, count] of votes) {
      if (count > bestCount) {
        bestTab = tabId
        bestCount = count
      }
    }
    return bestTab
  }

  return fallbackTabId
}

export type ReportAgentTabGroup = {
  tabId: string
  tabLabel: string
  sessions: {
    sessionId: string
    rows: StoredAgentMessage[]
    turns: ReportConversationTurn[]
    updatedAt: string
  }[]
  messageCount: number
}

/** Group agent sessions under document section tabs (sidebar order). */
export function groupAgentSessionsByTab(args: {
  messages: StoredAgentMessage[]
  documentTabs: DocTab[]
  tabBodies: Record<string, Json | null>
  docBodyJson: Json | null
  workspaceActiveTabId: string | null
}): ReportAgentTabGroup[] {
  const fallbackTabId =
    args.workspaceActiveTabId ?? args.documentTabs[0]?.id ?? 'body'
  const tabLabelById = new Map(
    args.documentTabs.map((tab) => [tab.id, tab.label]),
  )
  const paraToTab = buildParaIdToTabIdMap(args)

  const bySession = new Map<string, StoredAgentMessage[]>()
  for (const row of args.messages) {
    const list = bySession.get(row.session_id) ?? []
    list.push(row)
    bySession.set(row.session_id, list)
  }

  const byTab = new Map<string, ReportAgentTabGroup['sessions']>()
  for (const [sessionId, rows] of bySession) {
    const tabId = resolveSessionTabId(rows, paraToTab, fallbackTabId)
    const turns = groupReportConversationTurns(rows)
    const session = {
      sessionId,
      rows,
      turns,
      updatedAt: rows[rows.length - 1]?.created_at ?? '',
    }
    const list = byTab.get(tabId) ?? []
    list.push(session)
    byTab.set(tabId, list)
  }

  const orderedTabIds =
    args.documentTabs.length > 0
      ? args.documentTabs.map((t) => t.id)
      : [fallbackTabId]

  const groups: ReportAgentTabGroup[] = []
  for (const tabId of orderedTabIds) {
    const sessions = byTab.get(tabId)
    if (!sessions?.length) continue
    sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    groups.push({
      tabId,
      tabLabel: tabLabelById.get(tabId) ?? 'Document tab',
      sessions,
      messageCount: sessions.reduce((n, s) => n + s.rows.length, 0),
    })
  }

  for (const [tabId, sessions] of byTab) {
    if (orderedTabIds.includes(tabId)) continue
    sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    groups.push({
      tabId,
      tabLabel: tabLabelById.get(tabId) ?? 'Other tab',
      sessions,
      messageCount: sessions.reduce((n, s) => n + s.rows.length, 0),
    })
  }

  return groups
}
