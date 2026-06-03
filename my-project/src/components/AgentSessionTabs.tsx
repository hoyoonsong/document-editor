import type { AgentSessionSummary } from '../lib/agentInteractions'

type Props = {
  sessions: AgentSessionSummary[]
  activeSessionId: string
  onSelect: (sessionId: string) => void
  onCloseTab: (sessionId: string) => void
  onNewChat: () => void
  onToggleHistory: () => void
  historyOpen: boolean
  disabled?: boolean
}

export function AgentSessionTabs({
  sessions,
  activeSessionId,
  onSelect,
  onCloseTab,
  onNewChat,
  onToggleHistory,
  historyOpen,
  disabled,
}: Props) {
  return (
    <div className="agent-session-tabs">
      <div className="agent-session-tabs__actions" role="tablist" aria-label="Agent chats">
        <button
          type="button"
          className="agent-session-tabs__new"
          onClick={onNewChat}
          disabled={disabled}
          title="New chat"
          aria-label="New chat"
        >
          +
        </button>
        <button
          type="button"
          className={`agent-session-tabs__history${historyOpen ? ' agent-session-tabs__history--open' : ''}`}
          onClick={onToggleHistory}
          disabled={disabled}
          title="Chat history"
          aria-label="Chat history"
          aria-expanded={historyOpen}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
            <path
              d="M12 7v5l3 2"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>
        <div className="agent-session-tabs__scroll">
          {sessions.map((s) => {
            const active = s.sessionId === activeSessionId
            return (
              <div
                key={s.sessionId}
                className={`agent-session-tabs__tab-wrap${active ? ' agent-session-tabs__tab-wrap--active' : ''}`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className="agent-session-tabs__tab"
                  onClick={() => onSelect(s.sessionId)}
                  disabled={disabled}
                  title={s.title}
                >
                  <span className="agent-session-tabs__tab-label">{s.title}</span>
                </button>
                <button
                  type="button"
                  className="agent-session-tabs__tab-close"
                  onClick={(e) => {
                    e.stopPropagation()
                    onCloseTab(s.sessionId)
                  }}
                  disabled={disabled}
                  aria-label={`Close ${s.title}`}
                  title="Close tab"
                >
                  ×
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
