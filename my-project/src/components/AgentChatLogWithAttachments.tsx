import type { AgentMessage } from '@eigenpal/docx-js-editor'
import { AgentChatLog, AgentTimeline } from '@eigenpal/docx-js-editor'
import { getToolDisplayName } from '@eigenpal/docx-editor-agents/react'
import { parseAttachmentsFromStoredContent } from '../lib/attachmentLabel'

type Props = {
  messages: AgentMessage[]
  loading?: boolean
  error?: string | null
  emptyState?: React.ReactNode
}

function UserMessageBubble({ message }: { message: AgentMessage }) {
  const { attachments, message: body } = parseAttachmentsFromStoredContent(message.text)

  return (
    <div className="agent-msg-user">
      {attachments.length > 0 ? (
        <div className="agent-msg-attachments">
          {attachments.map((a) => (
            <span key={a.label + a.text.slice(0, 12)} className="agent-msg-attachment">
              {a.label}
            </span>
          ))}
        </div>
      ) : null}
      {body ? <div className="agent-msg-user__text">{body}</div> : null}
    </div>
  )
}

/** Agent chat log with attachment chips on user messages. */
export function AgentChatLogWithAttachments({
  messages,
  loading,
  error,
  emptyState,
}: Props) {
  const hasCustomUser = messages.some((m) => {
    if (m.role !== 'user') return false
    return parseAttachmentsFromStoredContent(m.text).attachments.length > 0
  })

  if (!hasCustomUser) {
    return (
      <AgentChatLog
        messages={messages}
        loading={loading}
        error={error}
        emptyState={emptyState}
        humanizeToolName={getToolDisplayName}
      />
    )
  }

  return (
    <div className="agent-chat-log-rich">
      {messages.length === 0 && !loading ? emptyState : null}
      {messages.map((m) => {
        if (m.role === 'user') {
          return (
            <div key={m.id} className="agent-msg-group" data-role="user">
              <UserMessageBubble message={m} />
            </div>
          )
        }

        const showTimeline = m.toolCalls && m.toolCalls.length > 0
        const showText = m.text.length > 0
        return (
          <div key={m.id} className="agent-msg-group" data-role="assistant">
            {showTimeline ? (
              <AgentTimeline
                toolCalls={m.toolCalls!}
                streaming={m.status === 'streaming'}
                humanizeName={getToolDisplayName}
              />
            ) : null}
            {showText ? <div className="agent-msg-assistant">{m.text}</div> : null}
          </div>
        )
      })}
      {loading ? (
        <div className="agent-msg-thinking" aria-label="Thinking">
          <span />
          <span />
          <span />
        </div>
      ) : null}
      {error ? (
        <div className="agent-msg-error" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  )
}
