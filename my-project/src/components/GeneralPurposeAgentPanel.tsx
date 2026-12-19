import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useChat } from '@ai-sdk/react'
import {
  AgentSuggestionChip,
  type AgentMessage,
  type DocxEditorRef,
} from '@eigenpal/docx-js-editor'
import {
  useDocxAgentTools,
  type EditorRefLike,
} from '@eigenpal/docx-editor-agents/react'
import { toAgentMessages } from '@eigenpal/docx-editor-agents/ai-sdk/react'
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls } from 'ai'
import { AgentSessionHistory } from './AgentSessionHistory'
import { AgentSessionTabs } from './AgentSessionTabs'
import type { AiQuota } from '../lib/aiUsageLimits'
import { logAgentUsageEvent, refreshAgentQuotaWithRetry } from '../lib/aiQuota'
import {
  agentMessagesToChatLog,
  appendInFlightToLog,
  listAgentSessions,
  loadDocumentAgentMessages,
  mergeAssistantTurnMessages,
  newAgentSessionId,
  persistAgentMessage,
  storedRowsToUiMessages,
  toolCallsForStorage,
  type AgentSessionSummary,
  type StoredAgentMessage,
} from '../lib/agentInteractions'
import { AiUsageMeter } from './AiUsageMeter'
import { AgentChatLogWithAttachments } from './AgentChatLogWithAttachments'
import { AgentPasteComposer } from './AgentPasteComposer'
import { supabase } from '../lib/supabaseClient'
import {
  formatAttachmentLabel,
  formatMessageWithAttachments,
} from '../lib/attachmentLabel'

export type AgentComposerAttachment = {
  id: string
  text: string
  label: string
}

const SUGGESTIONS = [
  'Summarize this document in 5 bullets.',
  'What should I improve in the introduction?',
  'Find repetitive phrases and suggest fixes.',
]

function agentChatApiUrl(): string {
  if (typeof window !== 'undefined') {
    const host = window.location.hostname
    if (host === 'localhost' || host === '127.0.0.1') {
      return '/api/agent-chat'
    }
  }
  const base = import.meta.env.VITE_SUPABASE_URL
  return `${base}/functions/v1/agent-chat`
}

type Props = {
  editorRef: React.RefObject<DocxEditorRef | null>
  documentId: string
  userId: string
  /** Active document section tab when the agent runs (for AI report grouping). */
  workspaceTabId: string
  agentQuota: AiQuota | null
  autofillQuota: AiQuota | null
  showAutofillUsage: boolean
  withoutTools: boolean
  attachments: AgentComposerAttachment[]
  onAttachmentsChange: (next: AgentComposerAttachment[]) => void
  onAgentQuotaChange: (quota: AiQuota) => void
  onQuotaExceeded: () => void
}

function agentMessageToStoredRow(
  m: AgentMessage,
  documentId: string,
  userId: string,
  sessionId: string,
  workspaceTabId: string,
): StoredAgentMessage {
  return {
    id: m.id,
    document_id: documentId,
    user_id: userId,
    session_id: sessionId,
    role: m.role,
    content: m.text,
    tool_calls: toolCallsForStorage(m.toolCalls) ?? null,
    model: null,
    workspace_tab_id: workspaceTabId,
    created_at: new Date().toISOString(),
  }
}

function sessionsWithEphemeral(
  rows: StoredAgentMessage[],
  activeSessionId: string,
): AgentSessionSummary[] {
  const listed = listAgentSessions(rows)
  if (!activeSessionId || listed.some((s) => s.sessionId === activeSessionId)) {
    return listed
  }
  const firstUser = rows.find(
    (r) => r.session_id === activeSessionId && r.role === 'user',
  )
  return [
    {
      sessionId: activeSessionId,
      title: (firstUser?.content ?? 'New chat').trim().slice(0, 48) || 'New chat',
      updatedAt: new Date().toISOString(),
    },
    ...listed,
  ]
}

export function GeneralPurposeAgentPanel({
  editorRef,
  documentId,
  userId,
  workspaceTabId,
  agentQuota,
  autofillQuota,
  showAutofillUsage,
  withoutTools,
  attachments,
  onAttachmentsChange,
  onAgentQuotaChange,
  onQuotaExceeded,
}: Props) {
  const [input, setInput] = useState('')
  const [conversationLog, setConversationLog] = useState<AgentMessage[]>([])
  const [allSessions, setAllSessions] = useState<AgentSessionSummary[]>([])
  const [openSessionIds, setOpenSessionIds] = useState<string[]>([])
  const [activeSessionId, setActiveSessionId] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyLoaded, setHistoryLoaded] = useState(false)

  const tabsBarRef = useRef<HTMLDivElement>(null)
  const sessionIdRef = useRef(newAgentSessionId())
  const allRowsRef = useRef<StoredAgentMessage[]>([])
  const storedRowsRef = useRef<StoredAgentMessage[]>([])
  const persistedIdsRef = useRef<Set<string>>(new Set())
  const { executeToolCall, getContext } = useDocxAgentTools({
    editorRef: editorRef as React.RefObject<EditorRefLike | null>,
    author: 'Assistant',
  })
  const getContextRef = useRef(getContext)
  getContextRef.current = getContext
  const withoutToolsRef = useRef(withoutTools)
  withoutToolsRef.current = withoutTools

  const chatRef = useRef<{ addToolResult: (args: unknown) => Promise<void> } | null>(null)
  const loggedUsageMessageIds = useRef<Set<string>>(new Set())

  const refreshAgentQuota = useCallback(async () => {
    await refreshAgentQuotaWithRetry(onAgentQuotaChange)
  }, [onAgentQuotaChange])

  const recordAgentUsageForStep = useCallback(
    async (messageId: string, text: string, toolCalls?: AgentMessage['toolCalls']) => {
      if (withoutToolsRef.current) return
      if (loggedUsageMessageIds.current.has(messageId)) return
      loggedUsageMessageIds.current.add(messageId)

      const ok = await logAgentUsageEvent({
        userId,
        documentId,
        text,
        toolCalls,
      })
      if (ok) await refreshAgentQuota()
    },
    [userId, documentId, refreshAgentQuota],
  )

  useEffect(() => {
    void refreshAgentQuota()
  }, [refreshAgentQuota])

  const openSessionIdSet = useMemo(() => new Set(openSessionIds), [openSessionIds])

  const openSessions = useMemo(() => {
    const byId = new Map(allSessions.map((s) => [s.sessionId, s]))
    return openSessionIds
      .map((id) => byId.get(id))
      .filter((s): s is AgentSessionSummary => !!s)
  }, [openSessionIds, allSessions])

  const syncAllSessions = useCallback(
    (rows: StoredAgentMessage[]) => {
      setAllSessions(sessionsWithEphemeral(rows, sessionIdRef.current))
    },
    [],
  )

  const applySession = useCallback((sessionId: string) => {
    sessionIdRef.current = sessionId
    const rows = allRowsRef.current.filter((r) => r.session_id === sessionId)
    storedRowsRef.current = rows
    persistedIdsRef.current = new Set(rows.map((r) => r.id))
    setConversationLog(agentMessagesToChatLog(rows))
  }, [])

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: agentChatApiUrl(),
        async headers() {
          const { data } = await supabase.auth.getSession()
          const token = data.session?.access_token
          return {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
          }
        },
        prepareSendMessagesRequest: ({ messages: inFlight }) => ({
          body: {
            messages: [
              ...storedRowsToUiMessages(storedRowsRef.current),
              ...inFlight,
            ],
            documentId,
            context: withoutToolsRef.current
              ? undefined
              : getContextRef.current(),
            withoutTools: withoutToolsRef.current,
          },
        }),
      }),
    [],
  )

  const chat = useChat({
    id: `agent-${documentId}-${userId}`,
    messages: [],
    transport,
    sendAutomaticallyWhen: (opts) => {
      if (withoutToolsRef.current) return false
      return lastAssistantMessageIsCompleteWithToolCalls(opts)
    },
    onError: (err) => {
      if (err.message.includes('quota') || err.message.includes('429')) {
        void refreshAgentQuota()
        if (!withoutToolsRef.current) onQuotaExceeded()
      }
    },
    onToolCall: ({ toolCall }) => {
      if (withoutToolsRef.current) return
      // Server-executed tools (e.g. fetch_url) already have results in the stream.
      if (toolCall.toolName === 'fetch_url') return
      const result = executeToolCall(
        toolCall.toolName,
        (toolCall.input ?? {}) as Record<string, unknown>,
      )
      const output =
        typeof result.data === 'string'
          ? result.data
          : (result.error ?? JSON.stringify(result.data ?? null))
      void chatRef.current?.addToolResult({
        tool: toolCall.toolName,
        toolCallId: toolCall.toolCallId,
        output,
      })
    },
    onFinish: ({ message, messages: finishedMessages, isAbort, isError }) => {
      if (isAbort || isError) return

      const uiMessages = finishedMessages as Parameters<
        typeof lastAssistantMessageIsCompleteWithToolCalls
      >[0]['messages']

      const stepParts = toAgentMessages([message], 'done')
      const stepAssistant = stepParts.find((m) => m.role === 'assistant')

      if (lastAssistantMessageIsCompleteWithToolCalls({ messages: uiMessages })) {
        if (stepAssistant) {
          void recordAgentUsageForStep(
            stepAssistant.id,
            stepAssistant.text,
            stepAssistant.toolCalls,
          )
        }
        return
      }

      const all = toAgentMessages(finishedMessages, 'done')
      const fresh = all.filter((m) => !persistedIdsRef.current.has(m.id))
      for (const m of fresh) {
        persistedIdsRef.current.add(m.id)
      }

      const assistant = mergeAssistantTurnMessages(fresh)
      if (!assistant) {
        chat.setMessages([])
        return
      }

      persistedIdsRef.current.add(assistant.id)

      const row = agentMessageToStoredRow(
        assistant,
        documentId,
        userId,
        sessionIdRef.current,
        workspaceTabId,
      )
      allRowsRef.current = [...allRowsRef.current, row]
      storedRowsRef.current = [...storedRowsRef.current, row]
      setConversationLog((prev) => [...prev, assistant])
      syncAllSessions(allRowsRef.current)

      void (async () => {
        await persistAgentMessage({
          messageId: assistant.id,
          documentId,
          userId,
          sessionId: sessionIdRef.current,
          role: 'assistant',
          content: assistant.text,
          toolCalls: toolCallsForStorage(assistant.toolCalls),
          workspaceTabId,
          countTowardQuota: !withoutToolsRef.current,
        })
        loggedUsageMessageIds.current.add(assistant.id)
        await refreshAgentQuota()
      })()

      chat.setMessages([])
    },
  })
  chatRef.current = chat as unknown as typeof chatRef.current

  const isLoading = chat.status === 'submitted' || chat.status === 'streaming'

  useEffect(() => {
    let cancelled = false
    setHistoryLoaded(false)
    setConversationLog([])
    setAllSessions([])
    setOpenSessionIds([])
    setActiveSessionId('')
    setHistoryOpen(false)
    allRowsRef.current = []
    storedRowsRef.current = []
    persistedIdsRef.current.clear()
    const newSession = newAgentSessionId()
    sessionIdRef.current = newSession
    chat.setMessages([])

    void (async () => {
      const rows = await loadDocumentAgentMessages(documentId, userId)
      if (cancelled) return

      allRowsRef.current = rows
      const listed = listAgentSessions(rows)
      const active = listed[0]?.sessionId ?? newSession
      sessionIdRef.current = active
      setActiveSessionId(active)
      const all = sessionsWithEphemeral(rows, active)
      setAllSessions(all)
      setOpenSessionIds(
        listed.length > 0 ? listed.map((s) => s.sessionId) : [active],
      )
      applySession(active)
      setHistoryLoaded(true)
    })()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when document/user changes
  }, [documentId, userId, applySession])

  const displayMessages = useMemo(() => {
    if (!isLoading) return conversationLog
    const inFlight = toAgentMessages(chat.messages, chat.status)
    return appendInFlightToLog(conversationLog, inFlight)
  }, [conversationLog, isLoading, chat.messages, chat.status])

  const selectSession = useCallback(
    (sessionId: string) => {
      if (sessionId === activeSessionId || isLoading) return
      setActiveSessionId(sessionId)
      sessionIdRef.current = sessionId
      applySession(sessionId)
      chat.setMessages([])
    },
    [activeSessionId, isLoading, applySession, chat],
  )

  const startNewChat = useCallback(() => {
    if (isLoading) return
    const id = newAgentSessionId()
    sessionIdRef.current = id
    setActiveSessionId(id)
    storedRowsRef.current = []
    persistedIdsRef.current.clear()
    setConversationLog([])
    const summary: AgentSessionSummary = {
      sessionId: id,
      title: 'New chat',
      updatedAt: new Date().toISOString(),
    }
    setAllSessions((prev) => [summary, ...prev.filter((s) => s.sessionId !== id)])
    setOpenSessionIds((prev) => [id, ...prev.filter((x) => x !== id)])
    chat.setMessages([])
  }, [isLoading, chat])

  const openSessionFromHistory = useCallback(
    (sessionId: string) => {
      if (isLoading) return
      setOpenSessionIds((prev) =>
        prev.includes(sessionId) ? prev : [sessionId, ...prev],
      )
      selectSession(sessionId)
    },
    [isLoading, selectSession],
  )

  const closeTab = useCallback(
    (sessionId: string) => {
      if (isLoading) return
      const nextOpen = openSessionIds.filter((id) => id !== sessionId)
      setOpenSessionIds(nextOpen)

      if (sessionId !== activeSessionId) return

      if (nextOpen.length > 0) {
        selectSession(nextOpen[0]!)
        return
      }
      startNewChat()
    },
    [isLoading, openSessionIds, activeSessionId, selectSession, startNewChat],
  )

  const sendMessage = useCallback(
    (overrideText?: string) => {
      const text = (overrideText ?? input).trim()
      const hasAttachments = attachments.length > 0
      if ((!text && !hasAttachments) || isLoading) return

      if (!withoutTools && agentQuota && agentQuota.remaining <= 0) {
        onQuotaExceeded()
        return
      }

      const fullText = formatMessageWithAttachments(
        text,
        attachments.map((a) => ({ label: a.label, text: a.text })),
      )

      const userMsg: AgentMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        text: fullText,
        status: 'done',
      }

      persistedIdsRef.current.add(userMsg.id)
      const row = agentMessageToStoredRow(
        userMsg,
        documentId,
        userId,
        sessionIdRef.current,
        workspaceTabId,
      )
      allRowsRef.current = [...allRowsRef.current, row]
      storedRowsRef.current = [...storedRowsRef.current, row]
      setConversationLog((prev) => [...prev, userMsg])
      syncAllSessions(allRowsRef.current)
      const titleSource = text || attachments[0]?.label || 'New chat'
      setAllSessions((prev) =>
        prev.map((s) =>
          s.sessionId === sessionIdRef.current
            ? { ...s, title: titleSource.slice(0, 48), updatedAt: new Date().toISOString() }
            : s,
        ),
      )

      void persistAgentMessage({
        messageId: userMsg.id,
        documentId,
        userId,
        sessionId: sessionIdRef.current,
        role: 'user',
        content: fullText,
        workspaceTabId,
      })

      void chat.sendMessage({
        id: userMsg.id,
        role: 'user',
        parts: [{ type: 'text', text: fullText }],
      })
      if (!overrideText) setInput('')
      onAttachmentsChange([])
    },
    [chat, documentId, userId, workspaceTabId, input, isLoading, syncAllSessions, withoutTools, agentQuota, onQuotaExceeded, attachments, onAttachmentsChange],
  )

  const attachPastedText = useCallback(
    (text: string) => {
      const excerpt = text.trim()
      if (!excerpt) return
      if (attachments.some((a) => a.text === excerpt)) return
      onAttachmentsChange([
        ...attachments,
        {
          id: crypto.randomUUID(),
          text: excerpt,
          label: formatAttachmentLabel(excerpt),
        },
      ])
    },
    [attachments, onAttachmentsChange],
  )

  const error = chat.error ? chat.error.message : null

  return (
    <div className="agent-panel-content">
      <div className="agent-session-tabs-bar" ref={tabsBarRef}>
        <AgentSessionTabs
          sessions={openSessions}
          activeSessionId={activeSessionId}
          onSelect={selectSession}
          onCloseTab={closeTab}
          onNewChat={startNewChat}
          onToggleHistory={() => setHistoryOpen((o) => !o)}
          historyOpen={historyOpen}
          disabled={!historyLoaded || isLoading}
        />
        <AiUsageMeter
          autofillQuota={autofillQuota}
          agentQuota={agentQuota}
          showAutofill={showAutofillUsage}
          limitedMode={withoutTools}
        />
        <AgentSessionHistory
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          sessions={allSessions}
          openSessionIds={openSessionIdSet}
          activeSessionId={activeSessionId}
          onOpen={openSessionFromHistory}
          anchorRef={tabsBarRef}
        />
      </div>
      <AgentChatLogWithAttachments
        messages={displayMessages}
        loading={isLoading || !historyLoaded}
        error={error}
        emptyState={
          historyLoaded && conversationLog.length === 0 ? (
            <div className="agent-panel-welcome">
              <div className="agent-panel-welcome__title">General-purpose agent</div>
              <p className="agent-panel-welcome__body">
                Ask anything about your document. Each tab is a separate chat — nothing
                re-runs when you come back.
              </p>
              <div className="agent-panel-welcome__chips">
                {SUGGESTIONS.map((s) => (
                  <AgentSuggestionChip
                    key={s}
                    label={s}
                    onClick={() => sendMessage(s)}
                    disabled={isLoading}
                  />
                ))}
              </div>
            </div>
          ) : null
        }
      />
      <div className="agent-composer-stack">
        {attachments.length > 0 ? (
          <div className="agent-composer-attachments">
            {attachments.map((a) => (
              <span key={a.id} className="agent-composer-attachment">
                <span className="agent-composer-attachment__label">{a.label}</span>
                <button
                  type="button"
                  className="agent-composer-attachment__remove"
                  aria-label="Remove attachment"
                  onClick={() =>
                    onAttachmentsChange(attachments.filter((x) => x.id !== a.id))
                  }
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <AgentPasteComposer
          value={input}
          onChange={setInput}
          onSubmit={() => sendMessage()}
          onAttachPaste={attachPastedText}
          canSend={Boolean(input.trim() || attachments.length > 0)}
          disabled={isLoading || !historyLoaded}
          placeholder="Ask the agent…"
          footnote="Saved to your account — only new messages call the AI."
        />
      </div>
    </div>
  )
}
