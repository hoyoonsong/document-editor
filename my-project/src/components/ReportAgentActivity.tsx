import { useMemo } from 'react'
import type { Json } from '../types/database'
import type { DocTab } from './DocumentTabsSidebar'
import type { StoredAgentMessage } from '../lib/agentInteractions'
import {
  groupAgentSessionsByTab,
  paragraphTextById,
  type ReportConversationTurn,
} from '../lib/reportAgentTurns'
import { ReportAgentRichText } from '../lib/reportAgentText'
import { ReportAgentToolCard } from './ReportAgentToolCard'

type Props = {
  messages: StoredAgentMessage[]
  documentTabs: DocTab[]
  tabBodies: Record<string, Json | null>
  docBodyJson: Json | null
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

function sessionTitle(turns: ReportConversationTurn[]): string {
  const first = turns[0]?.user.content.trim()
  if (!first) return 'Chat'
  return first.length > 56 ? `${first.slice(0, 56)}…` : first
}

function bodyJsonForTab(
  tabId: string,
  tabBodies: Record<string, Json | null>,
  docBodyJson: Json | null,
  documentTabs: DocTab[],
  workspaceActiveTabId: string | null,
): Json | null {
  const tabBody = tabBodies[tabId]
  if (tabBody != null) return tabBody
  const primaryTabId = workspaceActiveTabId ?? documentTabs[0]?.id
  const usesDocBody =
    documentTabs.length === 1 || tabId === primaryTabId
  if (usesDocBody && docBodyJson != null) return docBodyJson
  return null
}

function ReportTurn({
  turn,
  paraMap,
}: {
  turn: ReportConversationTurn
  paraMap: Map<string, string>
}) {
  const visibleSteps = turn.toolCalls

  return (
    <article className="report-agent-turn-block">
      <div className="report-agent-turn-block__user">
        <div className="report-agent-bubble report-agent-bubble--user">
          {turn.user.content.trim()}
        </div>
        <time className="report-agent-turn-block__time" dateTime={turn.user.created_at}>
          {formatWhen(turn.user.created_at)}
        </time>
      </div>

      {(visibleSteps.length > 0 || turn.assistantText.trim()) && (
        <div className="report-agent-turn-block__assistant">
          {visibleSteps.length > 0 ? (
            <ol className="report-agent-steps">
              {visibleSteps.map((tc, i) => (
                <ReportAgentToolCard
                  key={tc.id}
                  toolCall={tc}
                  index={i}
                  paragraphTextById={paraMap}
                />
              ))}
            </ol>
          ) : null}

          {turn.assistantText.trim() ? (
            <div className="report-agent-bubble report-agent-bubble--assistant">
              <ReportAgentRichText text={turn.assistantText} />
            </div>
          ) : null}
        </div>
      )}
    </article>
  )
}

function ReportAgentSession({
  turns,
  updatedAt,
  paraMap,
}: {
  turns: ReportConversationTurn[]
  updatedAt: string
  paraMap: Map<string, string>
}) {
  return (
    <section className="report-agent-session">
      <header className="report-agent-session__head">
        <div>
          <h4 className="report-agent-session__title">{sessionTitle(turns)}</h4>
          <p className="report-agent-session__meta">
            {turns.length} turn{turns.length === 1 ? '' : 's'}
          </p>
        </div>
        <time dateTime={updatedAt}>{formatWhen(updatedAt)}</time>
      </header>
      <div className="report-agent-session__thread">
        {turns.map((turn) => (
          <ReportTurn key={turn.id} turn={turn} paraMap={paraMap} />
        ))}
      </div>
    </section>
  )
}

export function ReportAgentActivity({
  messages,
  documentTabs,
  tabBodies,
  docBodyJson,
  workspaceActiveTabId,
  activeTabId,
}: Props) {
  const activeGroup = useMemo(() => {
    const groups = groupAgentSessionsByTab({
      messages,
      documentTabs,
      tabBodies,
      docBodyJson,
      workspaceActiveTabId,
    })
    return groups.find((group) => group.tabId === activeTabId) ?? null
  }, [
    messages,
    documentTabs,
    tabBodies,
    docBodyJson,
    workspaceActiveTabId,
    activeTabId,
  ])

  const paraMap = useMemo(() => {
    const body = bodyJsonForTab(
      activeTabId,
      tabBodies,
      docBodyJson,
      documentTabs,
      workspaceActiveTabId,
    )
    return paragraphTextById(body)
  }, [activeTabId, tabBodies, docBodyJson, documentTabs, workspaceActiveTabId])

  const tabLabel =
    documentTabs.find((tab) => tab.id === activeTabId)?.label ?? 'this tab'

  if (!activeGroup || activeGroup.sessions.length === 0) {
    return (
      <p className="report-agent-activity__empty">
        No agent conversations on {tabLabel} yet.
      </p>
    )
  }

  return (
    <div className="report-agent-activity">
      <div className="report-agent-sessions">
        {activeGroup.sessions.map((session) => (
          <ReportAgentSession
            key={session.sessionId}
            turns={session.turns}
            updatedAt={session.updatedAt}
            paraMap={paraMap}
          />
        ))}
      </div>
    </div>
  )
}
