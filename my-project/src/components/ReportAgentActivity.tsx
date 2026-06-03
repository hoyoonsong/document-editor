import { useMemo } from 'react'
import { getToolDisplayName } from '@eigenpal/docx-editor-agents/react'
import type { StoredAgentMessage } from '../lib/agentInteractions'

type Props = {
  messages: StoredAgentMessage[]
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

export function ReportAgentActivity({ messages }: Props) {
  const sessions = useMemo(() => {
    const map = new Map<string, StoredAgentMessage[]>()
    for (const m of messages) {
      const list = map.get(m.session_id) ?? []
      list.push(m)
      map.set(m.session_id, list)
    }
    return [...map.entries()].sort((a, b) => {
      const aLast = a[1][a[1].length - 1]?.created_at ?? ''
      const bLast = b[1][b[1].length - 1]?.created_at ?? ''
      return bLast.localeCompare(aLast)
    })
  }, [messages])

  if (messages.length === 0) return null

  return (
    <aside className="report-agent-activity" aria-label="Agent activity">
      <h2 className="report-agent-activity__title">Agent conversations</h2>
      <p className="report-agent-activity__hint">
        Prompts and replies from the in-document assistant. Tool steps are listed under each
        assistant message.
      </p>
      <div className="report-agent-activity__sessions">
        {sessions.map(([sessionId, turns]) => (
          <section key={sessionId} className="report-agent-session">
            <header className="report-agent-session__head">
              <span className="report-agent-session__label">Session</span>
              <time dateTime={turns[0]?.created_at}>
                {formatWhen(turns[0]?.created_at ?? '')}
              </time>
            </header>
            <ol className="report-agent-session__turns">
              {turns.map((turn) => (
                <li
                  key={turn.id}
                  className={`report-agent-turn report-agent-turn--${turn.role}`}
                >
                  <div className="report-agent-turn__meta">
                    <span className="report-agent-turn__role">
                      {turn.role === 'user' ? 'You' : 'Assistant'}
                    </span>
                    <time dateTime={turn.created_at}>{formatWhen(turn.created_at)}</time>
                  </div>
                  {turn.content.trim() ? (
                    <p className="report-agent-turn__text">{turn.content}</p>
                  ) : null}
                  {turn.tool_calls?.length ? (
                    <ul className="report-agent-turn__tools">
                      {turn.tool_calls.map((tc) => (
                        <li key={tc.id}>
                          <span className="report-agent-turn__tool-name">
                            {getToolDisplayName(tc.name)}
                          </span>
                          {tc.error ? (
                            <span className="report-agent-turn__tool-err">{tc.error}</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </aside>
  )
}
