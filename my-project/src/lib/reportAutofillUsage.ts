import type { DocTab } from '../components/DocumentTabsSidebar'
import { supabase } from './supabaseClient'

export type AutofillUsageEvent = {
  id: string
  workspace_tab_id: string | null
  created_at: string
  approx_tokens: number | null
  accepted_text: string
}

export type ReportAutofillTabGroup = {
  tabId: string
  tabLabel: string
  events: AutofillUsageEvent[]
}

export async function loadDocumentAutofillUsage(
  documentId: string,
  limit = 500,
): Promise<AutofillUsageEvent[]> {
  const { data, error } = await supabase
    .from('ai_usage_events')
    .select('id, workspace_tab_id, created_at, approx_tokens, accepted_text')
    .eq('document_id', documentId)
    .eq('feature', 'autofill')
    .not('accepted_text', 'is', null)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) {
    console.warn('loadDocumentAutofillUsage:', error.message)
    return []
  }

  return (data ?? [])
    .map((row) => {
      const accepted =
        typeof row.accepted_text === 'string' ? row.accepted_text.trim() : ''
      if (!accepted) return null
      return {
        id: row.id,
        workspace_tab_id:
          typeof row.workspace_tab_id === 'string' ? row.workspace_tab_id : null,
        created_at: row.created_at,
        approx_tokens:
          typeof row.approx_tokens === 'number' ? row.approx_tokens : null,
        accepted_text: accepted,
      }
    })
    .filter((row): row is AutofillUsageEvent => row != null)
}

export function groupAutofillUsageByTab(args: {
  events: AutofillUsageEvent[]
  documentTabs: DocTab[]
  workspaceActiveTabId: string | null
}): ReportAutofillTabGroup[] {
  const fallbackTabId =
    args.workspaceActiveTabId ?? args.documentTabs[0]?.id ?? 'body'
  const tabLabelById = new Map(
    args.documentTabs.map((tab) => [tab.id, tab.label]),
  )
  const byTab = new Map<string, AutofillUsageEvent[]>()

  for (const event of args.events) {
    const tabId = event.workspace_tab_id ?? fallbackTabId
    const list = byTab.get(tabId) ?? []
    list.push(event)
    byTab.set(tabId, list)
  }

  const orderedTabIds =
    args.documentTabs.length > 0
      ? args.documentTabs.map((t) => t.id)
      : [fallbackTabId]

  const groups: ReportAutofillTabGroup[] = []
  for (const tabId of orderedTabIds) {
    const events = byTab.get(tabId)
    if (!events?.length) continue
    groups.push({
      tabId,
      tabLabel: tabLabelById.get(tabId) ?? 'Document tab',
      events,
    })
  }

  for (const [tabId, events] of byTab) {
    if (orderedTabIds.includes(tabId)) continue
    groups.push({
      tabId,
      tabLabel: tabLabelById.get(tabId) ?? 'Other tab',
      events,
    })
  }

  return groups
}
