import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { useChat } from '@ai-sdk/react'
import { type AgentMessage } from '@eigenpal/docx-js-editor'
import { toAgentMessages } from '@eigenpal/docx-editor-agents/ai-sdk/react'
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithToolCalls,
} from 'ai'
import type { Editor } from '@tiptap/core'
import {
  agentMessagesToChatLog,
  appendInFlightToLog,
  listAgentSessions,
  mergeAssistantTurnMessages,
  newAgentSessionId,
  storedRowsToUiMessages,
  toolCallsForStorage,
  type AgentSessionSummary,
  type StoredAgentMessage,
} from '../lib/agentInteractions'
import { AgentSessionTabs } from '../components/AgentSessionTabs'
import { AgentSessionHistory } from '../components/AgentSessionHistory'
import { executeFormAgentTool } from './formAgentTools'
import {
  formatAttachmentLabel,
  formatMessageWithAttachments,
  parseAttachmentsFromStoredContent,
} from '../lib/attachmentLabel'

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

type AuthPayload = {
  ok?: boolean
  signedIn?: boolean
  accessToken?: string
  refreshToken?: string | null
  userId?: string | null
  email?: string | null
  supabaseUrl?: string
  anonKey?: string
  needsAuth?: boolean
  error?: string
  canUseAiAgent?: boolean
  featurePermissions?: {
    ai_autofill_enabled?: boolean
    ai_report_visible?: boolean
    ai_agent_enabled?: boolean
  } | null
}

type Props = {
  documentId: string | null
  /** Real workspace tab id for this form field (falls back to form-copilot). */
  workspaceTabId?: string | null
  fieldLabel: string
  getFieldText: () => string
  editorRef: RefObject<Editor | null>
  onEditsApplied: () => void
  onApplyDraft: (text: string) => void
  onRequestSignIn: () => void
  sendBg: <T = unknown>(msg: Record<string, unknown>) => Promise<T>
  profileFacts?: string
  selectionQuote?: string | null
  onSelectionQuoteClear?: () => void
}

const SUGGESTIONS = [
  'Improve clarity and flow.',
  'Make this more concise.',
  'Rewrite in a warmer tone.',
]

function extractAnswerFence(text: string): string | null {
  const m = text.match(/```answer\s*\n([\s\S]*?)```/i)
  if (!m?.[1]) return null
  const body = m[1].trim()
  return body || null
}

function stripAnswerFence(text: string): string {
  return text.replace(/```answer\s*\n([\s\S]*?)```/gi, '').trim()
}

function stripTrailingChatter(text: string): string {
  return text
    .replace(
      /\n*(Feel free to|Would you like|Let me know|Happy to help|Hope this helps)[\s\S]*$/i,
      '',
    )
    .trim()
}

/** Drop coaching preamble so Apply? only pastes the actual field draft. */
function stripLeadingPreamble(text: string): string {
  let body = text.trim()
  if (!body) return body

  // Prefer content after a markdown rule
  const hrParts = body.split(/\n-{3,}\n/)
  if (hrParts.length > 1) {
    const after = hrParts.slice(1).join('\n').trim()
    if (after.length > 40) body = after
  }

  // Prefer content after “Here’s a suggestion:” / similar lead-ins
  const leadIn = body.match(
    /(?:here(?:'s| is) (?:a )?suggestion[^:\n]*:|you might (?:expand|try|write|use|add)[^:\n]*:|expanded (?:version|draft)[^:\n]*:|try something like[^:\n]*:)\s*([\s\S]+)/i,
  )
  if (leadIn?.[1] && leadIn[1].trim().length > 40) {
    body = leadIn[1].trim()
  }

  // Drop opening coaching paragraphs
  const paras = body.split(/\n{2,}/)
  while (
    paras.length > 1 &&
    /^(to create|consider |here's a suggestion|you could|one way to|a smoother|for a smoother|to expand|i suggest)/i.test(
      paras[0]!.trim(),
    )
  ) {
    paras.shift()
  }
  return paras.join('\n\n').trim()
}

/** Pull a field-ready draft out of a chatty assistant reply. */
function extractApplyCandidate(raw: string): string | null {
  const fenced = extractAnswerFence(raw)
  if (fenced) return stripTrailingChatter(fenced)

  let body = stripLeadingPreamble(stripTrailingChatter(stripAnswerFence(raw)))
  if (!body) return null

  // Clarifying questions only — not a draft
  if (
    body.length < 280 &&
    /^(could you|can you|what |which |please share|which part|do you want)/i.test(
      body,
    )
  ) {
    return null
  }

  // Substantial prose / multi-line = offer Apply?
  const substantive =
    body.length >= 140 || (body.includes('\n') && body.length >= 80)
  if (!substantive) return null
  return body
}

/** Quiet when edits landed in the draft; otherwise show the full reply + Apply? when useful. */
function summarizeAssistant(m: AgentMessage): {
  line: string
  applyText: string | null
} {
  const suggestOk =
    m.toolCalls?.filter(
      (tc) =>
        tc.name === 'suggest_change' &&
        !tc.error &&
        typeof tc.result === 'string' &&
        /proposed/i.test(tc.result),
    ) ?? []
  if (suggestOk.length > 0) {
    return {
      line:
        suggestOk.length === 1
          ? 'Suggested an edit — review in the draft.'
          : `Suggested ${suggestOk.length} edits — review in the draft.`,
      applyText: null,
    }
  }

  const answer = extractAnswerFence(m.text)
  if (answer) {
    return { line: 'Draft ready.', applyText: answer }
  }

  const suggestFail =
    m.toolCalls?.some(
      (tc) =>
        tc.name === 'suggest_change' &&
        (Boolean(tc.error) ||
          (typeof tc.result === 'string' && /could not propose/i.test(tc.result))),
    ) ?? false

  let body = stripAnswerFence(m.text || '').trim()
  // Drop short accidental tool JSON / dumps (not real prose)
  if (
    body.length < 200 &&
    /paraId|suggest_change|read_document|Could not propose/i.test(body)
  ) {
    body = ''
  }
  if (!body) {
    const anySuggest = m.toolCalls?.some((tc) => tc.name === 'suggest_change')
    return {
      line: anySuggest ? 'Suggested an edit — review in the draft.' : 'Done.',
      applyText: null,
    }
  }

  const applyText =
    suggestFail && body.length > 60
      ? stripLeadingPreamble(stripTrailingChatter(body))
      : extractApplyCandidate(m.text || body)

  return { line: body, applyText }
}

function agentApiFallback(): string {
  const base = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(
    /\/$/,
    '',
  )
  return base ? `${base}/functions/v1/agent-chat` : '/functions/v1/agent-chat'
}

/** Keep the editor alive if the agent sidebar throws. */
export class FormAgentErrorBoundary extends Component<
  { children: ReactNode; onError?: (msg: string) => void },
  { error: string | null }
> {
  state: { error: string | null } = { error: null }

  static getDerivedStateFromError(err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) }
  }

  componentDidCatch(err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    this.props.onError?.(msg)
    console.error('[form-agent]', err)
  }

  render() {
    if (this.state.error) {
      return (
        <aside className="joc-agent-sidebar" aria-label="AI Chatbot">
          <header className="joc-agent-sidebar__head">
            <span className="joc-agent-sidebar__title">AI Chatbot</span>
          </header>
          <div className="joc-agent-sidebar__empty">
            <p>Agent failed to load: {this.state.error}</p>
            <button
              type="button"
              className="joc-btn joc-btn-sm"
              onClick={() => this.setState({ error: null })}
            >
              Retry
            </button>
          </div>
        </aside>
      )
    }
    return this.props.children
  }
}

export function FormAgentSidebar({
  documentId,
  workspaceTabId = null,
  fieldLabel,
  getFieldText,
  editorRef,
  onEditsApplied,
  onApplyDraft,
  onRequestSignIn,
  sendBg,
  profileFacts = '',
  selectionQuote = null,
  onSelectionQuoteClear,
}: Props) {
  const [input, setInput] = useState('')
  const [conversationLog, setConversationLog] = useState<AgentMessage[]>([])
  const [authReady, setAuthReady] = useState(false)
  const [signedIn, setSignedIn] = useState(false)
  const [agentAllowed, setAgentAllowed] = useState(true)
  const [userId, setUserId] = useState<string | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  const [allSessions, setAllSessions] = useState<AgentSessionSummary[]>([])
  const [openSessionIds, setOpenSessionIds] = useState<string[]>([])
  const [activeSessionId, setActiveSessionId] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyLoaded, setHistoryLoaded] = useState(false)

  const sessionIdRef = useRef(newAgentSessionId())
  const allRowsRef = useRef<StoredAgentMessage[]>([])
  const storedRowsRef = useRef<StoredAgentMessage[]>([])
  const persistedIdsRef = useRef<Set<string>>(new Set())
  const authRef = useRef<AuthPayload | null>(null)
  const tabsBarRef = useRef<HTMLDivElement>(null)
  const getFieldTextRef = useRef(getFieldText)
  getFieldTextRef.current = getFieldText
  const fieldLabelRef = useRef(fieldLabel)
  fieldLabelRef.current = fieldLabel
  const documentIdRef = useRef(documentId)
  documentIdRef.current = documentId
  const workspaceTabIdRef = useRef(workspaceTabId)
  workspaceTabIdRef.current = workspaceTabId
  const profileFactsRef = useRef(profileFacts)
  profileFactsRef.current = profileFacts
  const selectionQuoteRef = useRef(selectionQuote)
  selectionQuoteRef.current = selectionQuote
  const onEditsAppliedRef = useRef(onEditsApplied)
  onEditsAppliedRef.current = onEditsApplied
  const chatRef = useRef<{
    setMessages: (m: never[]) => void
    addToolResult: (args: unknown) => Promise<void>
  } | null>(null)

  const applySession = useCallback((sessionId: string) => {
    sessionIdRef.current = sessionId
    const rows = allRowsRef.current.filter((r) => r.session_id === sessionId)
    storedRowsRef.current = rows
    persistedIdsRef.current = new Set(rows.map((r) => r.id))
    setConversationLog(agentMessagesToChatLog(rows))
    setActiveSessionId(sessionId)
  }, [])

  const syncAllSessions = useCallback((rows: StoredAgentMessage[]) => {
    setAllSessions(sessionsWithEphemeral(rows, sessionIdRef.current))
  }, [])

  const refreshAuth = useCallback(async () => {
    try {
      const resp = await sendBg<AuthPayload>({ type: 'GET_JOCUMENT_AUTH' })
      authRef.current = resp
      const ok = Boolean(resp?.signedIn && resp.accessToken && resp.supabaseUrl)
      const allowed =
        typeof resp?.canUseAiAgent === 'boolean'
          ? resp.canUseAiAgent
          : (resp?.featurePermissions?.ai_agent_enabled ?? true)
      setSignedIn(ok)
      setUserId(resp?.userId ?? null)
      setAgentAllowed(ok ? allowed : true)
      setAuthReady(true)
      return ok ? resp : null
    } catch {
      authRef.current = null
      setSignedIn(false)
      setUserId(null)
      setAgentAllowed(true)
      setAuthReady(true)
      return null
    }
  }, [sendBg])

  useEffect(() => {
    void refreshAuth()
  }, [refreshAuth])

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: agentApiFallback(),
        async prepareSendMessagesRequest({ messages: inFlight }) {
          const auth = authRef.current ?? (await refreshAuth())
          if (!auth?.accessToken || !auth.supabaseUrl || !auth.anonKey) {
            throw new Error('Sign in to use the agent')
          }
          const allowed =
            typeof auth.canUseAiAgent === 'boolean'
              ? auth.canUseAiAgent
              : (auth.featurePermissions?.ai_agent_enabled ?? true)
          if (!allowed) {
            throw new Error('AI agent is disabled for this account')
          }
          const inFlightIds = new Set(inFlight.map((m) => m.id))
          const history = storedRowsRef.current.filter((r) => !inFlightIds.has(r.id))
          return {
            api: `${auth.supabaseUrl.replace(/\/$/, '')}/functions/v1/agent-chat`,
            headers: {
              Authorization: `Bearer ${auth.accessToken}`,
              apikey: auth.anonKey,
              'Content-Type': 'application/json',
            },
            body: {
              messages: [...storedRowsToUiMessages(history), ...inFlight],
              documentId: documentIdRef.current ?? undefined,
              formCopilot: true,
              withoutTools: false,
              formFieldLabel: fieldLabelRef.current,
              formFieldText: getFieldTextRef.current(),
              formProfileFacts: profileFactsRef.current || undefined,
            },
          }
        },
      }),
    [refreshAuth],
  )

  const chat = useChat({
    id: `form-agent-${documentId || 'local'}`,
    messages: [],
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
    onError: (err) => {
      const msg = err.message || 'Agent error'
      if (/sign in|unauthorized|401/i.test(msg)) {
        setHint('Sign in to use the agent')
      } else if (/quota|429/i.test(msg)) {
        setHint('Agent quota exceeded')
      } else {
        setHint(msg.slice(0, 80))
      }
      window.setTimeout(() => setHint(null), 4000)
    },
    onToolCall: ({ toolCall }) => {
      // Server-executed tools (e.g. fetch_url) already have results in the stream.
      if (toolCall.toolName === 'fetch_url') return
      const result = executeFormAgentTool(
        editorRef.current,
        toolCall.toolName,
        (toolCall.input ?? {}) as Record<string, unknown>,
      )
      if (toolCall.toolName === 'suggest_change' && !result.error) {
        onEditsAppliedRef.current()
      }
      const output =
        typeof result.data === 'string'
          ? result.data
          : result.error
            ? result.error
            : JSON.stringify(result.data ?? null)
      void chatRef.current?.addToolResult({
        tool: toolCall.toolName,
        toolCallId: toolCall.toolCallId,
        output,
      })
    },
    onFinish: ({ messages: finishedMessages, isAbort, isError }) => {
      if (isAbort || isError) return

      const uiMessages = finishedMessages as Parameters<
        typeof lastAssistantMessageIsCompleteWithToolCalls
      >[0]['messages']

      // Mid tool-loop step — wait for more tool results / continuation
      if (lastAssistantMessageIsCompleteWithToolCalls({ messages: uiMessages })) {
        return
      }

      const all = toAgentMessages(finishedMessages, 'done')
      const fresh = all.filter((m) => !persistedIdsRef.current.has(m.id))
      for (const m of fresh) {
        persistedIdsRef.current.add(m.id)
      }

      const assistant = mergeAssistantTurnMessages(fresh)
      if (!assistant) {
        chatRef.current?.setMessages([])
        return
      }

      persistedIdsRef.current.add(assistant.id)
      setConversationLog((prev) => [...prev, assistant])

      const uid = userId || authRef.current?.userId
      const docId = documentIdRef.current
      if (docId && uid) {
        const row: StoredAgentMessage = {
          id: assistant.id,
          document_id: docId,
          user_id: uid,
          session_id: sessionIdRef.current,
          role: 'assistant',
          content: assistant.text,
          tool_calls: toolCallsForStorage(assistant.toolCalls) ?? null,
          model: null,
          workspace_tab_id: workspaceTabIdRef.current || 'form-copilot',
          created_at: new Date().toISOString(),
        }
        allRowsRef.current = [...allRowsRef.current, row]
        storedRowsRef.current = [...storedRowsRef.current, row]
        syncAllSessions(allRowsRef.current)
        void sendBg({
          type: 'FORM_AGENT_PERSIST_MESSAGE',
          messageId: assistant.id,
          documentId: docId,
          sessionId: sessionIdRef.current,
          role: 'assistant',
          content: assistant.text,
          workspaceTabId: workspaceTabIdRef.current || 'form-copilot',
          countTowardQuota: true,
        })
      }

      chatRef.current?.setMessages([])
    },
  })
  chatRef.current = chat as unknown as typeof chatRef.current

  useEffect(() => {
    let cancelled = false
    setConversationLog([])
    setAllSessions([])
    setOpenSessionIds([])
    setActiveSessionId('')
    setHistoryOpen(false)
    setHistoryLoaded(false)
    allRowsRef.current = []
    storedRowsRef.current = []
    persistedIdsRef.current.clear()
    const newSession = newAgentSessionId()
    sessionIdRef.current = newSession
    chatRef.current?.setMessages([])

    void (async () => {
      if (!documentId) {
        setActiveSessionId(newSession)
        setOpenSessionIds([newSession])
        setAllSessions(sessionsWithEphemeral([], newSession))
        setHistoryLoaded(true)
        return
      }
      const auth = await refreshAuth()
      if (!auth?.userId || cancelled) {
        setActiveSessionId(newSession)
        setOpenSessionIds([newSession])
        setAllSessions(sessionsWithEphemeral([], newSession))
        setHistoryLoaded(true)
        return
      }
      try {
        const resp = await sendBg<{
          ok?: boolean
          rows?: StoredAgentMessage[]
        }>({
          type: 'FORM_AGENT_LOAD_MESSAGES',
          documentId,
        })
        if (cancelled) return
        const rows = resp?.ok && Array.isArray(resp.rows) ? resp.rows : []
        allRowsRef.current = rows
        const listed = listAgentSessions(rows)
        const active = listed[0]?.sessionId ?? newSession
        sessionIdRef.current = active
        setActiveSessionId(active)
        setAllSessions(sessionsWithEphemeral(rows, active))
        setOpenSessionIds(
          listed.length > 0 ? listed.map((s) => s.sessionId) : [active],
        )
        applySession(active)
        setHistoryLoaded(true)
      } catch {
        if (!cancelled) {
          setActiveSessionId(newSession)
          setOpenSessionIds([newSession])
          setAllSessions(sessionsWithEphemeral([], newSession))
          setHistoryLoaded(true)
        }
      }
    })()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when doc changes
  }, [documentId])

  const isLoading = chat.status === 'submitted' || chat.status === 'streaming'

  const openSessionIdSet = useMemo(() => new Set(openSessionIds), [openSessionIds])

  const openSessions = useMemo(() => {
    const byId = new Map(allSessions.map((s) => [s.sessionId, s]))
    return openSessionIds
      .map((id) => byId.get(id))
      .filter((s): s is AgentSessionSummary => !!s)
  }, [openSessionIds, allSessions])

  const selectSession = useCallback(
    (sessionId: string) => {
      if (sessionId === activeSessionId || isLoading) return
      applySession(sessionId)
      chatRef.current?.setMessages([])
    },
    [activeSessionId, isLoading, applySession],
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
    chatRef.current?.setMessages([])
  }, [isLoading])

  const openSessionFromHistory = useCallback(
    (sessionId: string) => {
      if (isLoading) return
      setOpenSessionIds((prev) =>
        prev.includes(sessionId) ? prev : [sessionId, ...prev],
      )
      selectSession(sessionId)
      setHistoryOpen(false)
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

  const displayMessages = useMemo(() => {
    if (!isLoading) return conversationLog
    const inFlight = toAgentMessages(chat.messages, chat.status)
    return appendInFlightToLog(conversationLog, inFlight)
  }, [conversationLog, isLoading, chat.messages, chat.status])

  const sendMessage = useCallback(
    (overrideText?: string) => {
      const text = (overrideText ?? input).trim()
      const quote = selectionQuoteRef.current?.trim() ?? ''
      if ((!text && !quote) || isLoading) return

      if (!signedIn) {
        onRequestSignIn()
        return
      }

      const fullText = quote
        ? formatMessageWithAttachments(text, [
            { label: formatAttachmentLabel(quote), text: quote },
          ])
        : text

      const userMsg: AgentMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        text: fullText,
        status: 'done',
      }
      persistedIdsRef.current.add(userMsg.id)
      setConversationLog((prev) => [...prev, userMsg])

      const uid = userId || authRef.current?.userId
      const docId = documentIdRef.current
      if (docId && uid) {
        const row: StoredAgentMessage = {
          id: userMsg.id,
          document_id: docId,
          user_id: uid,
          session_id: sessionIdRef.current,
          role: 'user',
          content: fullText,
          tool_calls: null,
          model: null,
          workspace_tab_id: workspaceTabIdRef.current || 'form-copilot',
          created_at: new Date().toISOString(),
        }
        allRowsRef.current = [...allRowsRef.current, row]
        storedRowsRef.current = [...storedRowsRef.current, row]
        syncAllSessions(allRowsRef.current)
        setAllSessions((prev) =>
          prev.map((s) =>
            s.sessionId === sessionIdRef.current
              ? { ...s, title: (text || quote).slice(0, 48), updatedAt: new Date().toISOString() }
              : s,
          ),
        )
        void sendBg({
          type: 'FORM_AGENT_PERSIST_MESSAGE',
          messageId: userMsg.id,
          documentId: docId,
          sessionId: sessionIdRef.current,
          role: 'user',
          content: fullText,
          workspaceTabId: workspaceTabIdRef.current || 'form-copilot',
          countTowardQuota: false,
        })
      } else {
        setAllSessions((prev) =>
          prev.map((s) =>
            s.sessionId === sessionIdRef.current
              ? { ...s, title: (text || quote).slice(0, 48), updatedAt: new Date().toISOString() }
              : s,
          ),
        )
      }

      void chat.sendMessage({
        id: userMsg.id,
        role: 'user',
        parts: [{ type: 'text', text: fullText }],
      })
      if (!overrideText) setInput('')
      if (quote) onSelectionQuoteClear?.()
    },
    [chat, input, isLoading, signedIn, userId, onRequestSignIn, onSelectionQuoteClear, sendBg, syncAllSessions],
  )

  const onComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  return (
    <aside className="joc-agent-sidebar" aria-label="AI Chatbot">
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

      <header className="joc-agent-sidebar__head">
        {hint ? <span className="joc-agent-sidebar__hint">{hint}</span> : null}
      </header>

      <div className="joc-agent-sidebar__log">
        {!authReady ? (
          <p className="joc-agent-sidebar__empty">Loading…</p>
        ) : !signedIn ? (
          <div className="joc-agent-sidebar__empty">
            <p>Sign in to use the same Padder agent beside this field.</p>
            <button type="button" className="joc-btn primary joc-btn-sm" onClick={onRequestSignIn}>
              Sign in
            </button>
          </div>
        ) : !agentAllowed ? (
          <div className="joc-agent-sidebar__empty">
            <p>
              AI agent is disabled for your account. Ask your admin to enable it in
              Padder.
            </p>
          </div>
        ) : displayMessages.length === 0 ? (
          <div className="joc-agent-sidebar__empty">
            <p>Ask for an edit — suggestions appear in the draft.</p>
            <div className="joc-agent-sidebar__chips">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="joc-agent-chip"
                  disabled={isLoading}
                  onClick={() => sendMessage(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          displayMessages.map((m) => {
            if (m.role === 'user') {
              const parsed = parseAttachmentsFromStoredContent(m.text)
              return (
                <div key={m.id} className="joc-agent-msg joc-agent-msg--user">
                  {parsed.attachments.map((a) => (
                    <span key={a.label + a.text.slice(0, 12)} className="joc-agent-quote">
                      {a.label}
                    </span>
                  ))}
                  {parsed.message ? (
                    <div className="joc-agent-msg__text">{parsed.message}</div>
                  ) : null}
                </div>
              )
            }
            const { line, applyText } = summarizeAssistant(m)
            return (
              <div key={m.id} className="joc-agent-msg">
                <div className="joc-agent-msg__text">{line}</div>
                {applyText ? (
                  <div className="joc-agent-apply-row">
                    <button
                      type="button"
                      className="joc-btn primary joc-btn-sm joc-agent-apply"
                      onClick={() => onApplyDraft(applyText)}
                    >
                      Apply?
                    </button>
                  </div>
                ) : null}
              </div>
            )
          })
        )}
        {isLoading ? <p className="joc-agent-sidebar__typing">Thinking…</p> : null}
      </div>

      <div className="joc-agent-sidebar__composer">
        {selectionQuote ? (
          <div className="joc-agent-quote-row">
            <span className="joc-agent-quote">{formatAttachmentLabel(selectionQuote)}</span>
            <button
              type="button"
              className="joc-agent-quote__remove"
              aria-label="Remove selection"
              onClick={() => onSelectionQuoteClear?.()}
            >
              ×
            </button>
          </div>
        ) : null}
        <textarea
          className="joc-agent-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onComposerKeyDown}
          disabled={isLoading || !signedIn || !agentAllowed}
          placeholder={agentAllowed ? 'Ask the agent…' : 'Agent disabled'}
          rows={2}
        />
        <button
          type="button"
          className="joc-btn primary joc-btn-sm"
          disabled={
            isLoading ||
            !signedIn ||
            !agentAllowed ||
            (!input.trim() && !selectionQuote?.trim())
          }
          onClick={() => sendMessage()}
        >
          Send
        </button>
      </div>
    </aside>
  )
}
