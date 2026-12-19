import { useEffect, useMemo, useState } from 'react'
import type { DocTab } from './DocumentTabsSidebar'
import {
  groupAutofillUsageByTab,
  loadDocumentAutofillUsage,
  type AutofillUsageEvent,
} from '../lib/reportAutofillUsage'

type Props = {
  documentId: string
  documentTabs: DocTab[]
  workspaceActiveTabId: string | null
  activeTabId: string
}

function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

function AutofillEventList({ events }: { events: AutofillUsageEvent[] }) {
  return (
    <ol className="report-autofill-activity__list">
      {events.map((event) => (
        <li key={event.id} className="report-autofill-activity__item">
          <span className="report-autofill-activity__accepted">
            <span className="report-agent-diff__insert">
              {event.accepted_text}
            </span>
          </span>
          <time dateTime={event.created_at}>{formatWhen(event.created_at)}</time>
        </li>
      ))}
    </ol>
  )
}

export function ReportAutofillActivity({
  documentId,
  documentTabs,
  workspaceActiveTabId,
  activeTabId,
}: Props) {
  const [events, setEvents] = useState<AutofillUsageEvent[]>([])
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoaded(false)
    void (async () => {
      const rows = await loadDocumentAutofillUsage(documentId)
      if (cancelled) return
      setEvents(rows)
      setLoaded(true)
    })()
    return () => {
      cancelled = true
    }
  }, [documentId])

  const activeEvents = useMemo(() => {
    const groups = groupAutofillUsageByTab({
      events,
      documentTabs,
      workspaceActiveTabId,
    })
    return groups.find((group) => group.tabId === activeTabId)?.events ?? []
  }, [events, documentTabs, workspaceActiveTabId, activeTabId])

  const tabLabel =
    documentTabs.find((tab) => tab.id === activeTabId)?.label ?? 'this tab'

  if (!loaded) {
    return <p className="report-autofill-activity__loading">Loading auto complete activity…</p>
  }

  if (activeEvents.length === 0) {
    return (
      <p className="report-autofill-activity__empty">
        No Tab-accepted autocompletes on {tabLabel} yet.
      </p>
    )
  }

  return (
    <div className="report-autofill-activity">
      <AutofillEventList events={activeEvents} />
    </div>
  )
}
