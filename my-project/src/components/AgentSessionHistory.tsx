import { useEffect, useRef, type RefObject } from 'react'
import type { AgentSessionSummary } from '../lib/agentInteractions'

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

type Props = {
  open: boolean
  onClose: () => void
  sessions: AgentSessionSummary[]
  openSessionIds: Set<string>
  activeSessionId: string
  onOpen: (sessionId: string) => void
  /** Whole tab bar (includes history trigger) — clicks inside do not dismiss. */
  anchorRef: RefObject<HTMLElement | null>
}

export function AgentSessionHistory({
  open,
  onClose,
  sessions,
  openSessionIds,
  activeSessionId,
  onOpen,
  anchorRef,
}: Props) {
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node
      if (anchorRef.current?.contains(target)) return
      if (panelRef.current && !panelRef.current.contains(target)) {
        onClose()
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onClose, anchorRef])

  if (!open) return null

  return (
    <div className="agent-session-history" ref={panelRef} role="dialog" aria-label="Chat history">
      <div className="agent-session-history__head">
        <span className="agent-session-history__title">Chat history</span>
        <button
          type="button"
          className="agent-session-history__close"
          onClick={onClose}
          aria-label="Close history"
        >
          ×
        </button>
      </div>
      {sessions.length === 0 ? (
        <p className="agent-session-history__empty">No past chats yet.</p>
      ) : (
        <ul className="agent-session-history__list">
          {sessions.map((s) => {
            const isOpen = openSessionIds.has(s.sessionId)
            const isActive = s.sessionId === activeSessionId
            return (
              <li key={s.sessionId}>
                <button
                  type="button"
                  className={`agent-session-history__item${isActive ? ' agent-session-history__item--active' : ''}`}
                  onClick={() => {
                    onOpen(s.sessionId)
                    onClose()
                  }}
                >
                  <span className="agent-session-history__item-title">{s.title}</span>
                  <span className="agent-session-history__item-meta">
                    {formatWhen(s.updatedAt)}
                    {isOpen ? ' · open' : ''}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
