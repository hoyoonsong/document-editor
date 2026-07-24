import { StrictMode, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { plainTextToHtml } from '../lib/formDocBody'
import { FormAutofillExtension } from './tiptapAutofillExtension'
import { FormAgentSidebar, FormAgentErrorBoundary } from './FormAgentSidebar'
import {
  FormDeletion,
  FormInsertion,
  FormParagraph,
  FormParaIdExtension,
} from './formTrackedChanges'
import {
  acceptAllFormChanges,
  acceptChangeByRevision,
  countPendingChanges,
  focusPendingChange,
  listPendingChanges,
  plainTextAcceptingChanges,
  rejectChangeByRevision,
} from './formAgentTools'
import './form-editor.css'

type PageFieldSnapshot = {
  fieldKey: string
  label: string
  plaintext: string
  fieldIndex: number
}

type InitPayload = {
  type: 'JOCUMENT_FORM_INIT'
  fieldKey: string
  isEmail: boolean
  label: string
  hostname: string
  pagePath?: string
  pageUrl: string
  pageTitle: string
  fieldIndex?: number
  initialText: string
  pageFields?: PageFieldSnapshot[]
}

type SessionInfo = {
  signedIn: boolean
  email?: string | null
  appOrigin?: string | null
}

function postToParent(msg: Record<string, unknown>) {
  window.parent.postMessage(msg, '*')
}

async function sendBg<T = unknown>(msg: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(msg, (resp) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message))
          return
        }
        resolve(resp as T)
      })
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

async function resolveAppOriginFallback(): Promise<string> {
  try {
    const resp = await sendBg<{ appOrigin?: string }>({ type: 'RESOLVE_APP_ORIGIN' })
    if (resp?.appOrigin) return resp.appOrigin.replace(/\/$/, '')
  } catch {
    /* ignore */
  }
  return 'http://localhost:5176'
}

function FormEditorApp() {
  const [meta, setMeta] = useState<{
    fieldKey: string
    isEmail: boolean
    label: string
    hostname: string
    pagePath: string
    pageTitle: string
    fieldIndex: number
    pageFields: PageFieldSnapshot[]
  } | null>(null)
  const [session, setSession] = useState<SessionInfo>({ signedIn: false })
  const [docId, setDocId] = useState<string | null>(null)
  const [tabId, setTabId] = useState<string | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  const [agentOpen, setAgentOpen] = useState(false)
  const [pendingCount, setPendingCount] = useState(0)
  const [activeChangeIdx, setActiveChangeIdx] = useState(0)

  const syncTimer = useRef<number | null>(null)
  const draftTimer = useRef<number | null>(null)
  const docIdRef = useRef<string | null>(null)
  const tabIdRef = useRef<string | null>(null)
  const metaRef = useRef(meta)
  const editorRef = useRef<import('@tiptap/core').Editor | null>(null)

  useEffect(() => {
    docIdRef.current = docId
  }, [docId])
  useEffect(() => {
    tabIdRef.current = tabId
  }, [tabId])
  useEffect(() => {
    metaRef.current = meta
  }, [meta])

  useEffect(() => {
    postToParent({
      type: 'JOCUMENT_FORM_AGENT_LAYOUT',
      open: agentOpen,
      agentWidth: 280,
    })
  }, [agentOpen])

  const refreshSession = useCallback(async () => {
    try {
      const resp = await sendBg<{
        ok?: boolean
        signedIn?: boolean
        email?: string | null
        appOrigin?: string | null
      }>({ type: 'GET_JOCUMENT_SESSION' })
      setSession({
        signedIn: Boolean(resp?.signedIn),
        email: resp?.email ?? null,
        appOrigin: resp?.appOrigin ?? (await resolveAppOriginFallback()),
      })
      return Boolean(resp?.signedIn)
    } catch {
      setSession({ signedIn: false, appOrigin: await resolveAppOriginFallback() })
      return false
    }
  }, [])

  const ensureDocument = useCallback(
    async (
      fieldKey: string,
      hostname: string,
      label: string,
      pagePath: string,
      pageTitle: string,
      fieldIndex: number,
    ) => {
      const resp = await sendBg<{
        ok?: boolean
        documentId?: string | null
        tabId?: string | null
        needsAuth?: boolean
      }>({
        type: 'ENSURE_FORM_DOC',
        fieldKey,
        hostname,
        label,
        pagePath,
        pageTitle,
        fieldIndex,
      })
      if (!resp?.ok || !resp.documentId) return null
      setDocId(resp.documentId)
      docIdRef.current = resp.documentId
      if (resp.tabId) {
        setTabId(resp.tabId)
        tabIdRef.current = resp.tabId
      }
      return resp.documentId
    },
    [],
  )

  const saveLocalDraft = useCallback(async (plain: string) => {
    const m = metaRef.current
    if (!m) return
    try {
      await sendBg({
        type: 'SAVE_FORM_DRAFT',
        fieldKey: m.fieldKey,
        plaintext: plain,
        label: m.label,
        hostname: m.hostname,
        pagePath: m.pagePath,
        pageTitle: m.pageTitle,
        fieldIndex: m.fieldIndex,
        documentId: docIdRef.current,
        tabId: tabIdRef.current,
        title: `Form · ${m.hostname}`.slice(0, 120),
      })
    } catch {
      /* ignore */
    }
  }, [])

  const flushCloudSync = useCallback(
    async (plain: string): Promise<boolean> => {
      const m = metaRef.current
      if (!m) return false
      const signedIn = await refreshSession()
      if (!signedIn) {
        setHint('Sign in to save to Jocument')
        return false
      }
      let id = docIdRef.current
      if (!id) {
        id = await ensureDocument(
          m.fieldKey,
          m.hostname,
          m.label,
          m.pagePath,
          m.pageTitle,
          m.fieldIndex,
        )
        if (!id) {
          setHint('Could not create document')
          return false
        }
      }
      try {
        const resp = await sendBg<{
          ok?: boolean
          tabId?: string | null
          documentId?: string | null
          error?: string
        }>({
          type: 'SYNC_FORM_DOC',
          documentId: id,
          fieldKey: m.fieldKey,
          tabId: tabIdRef.current,
          hostname: m.hostname,
          label: m.label,
          pagePath: m.pagePath,
          pageTitle: m.pageTitle,
          fieldIndex: m.fieldIndex,
          plaintext: plain,
          pageFields: m.pageFields,
        })
        if (!resp?.ok) {
          setHint(resp?.error?.slice(0, 48) || 'Cloud save failed')
          window.setTimeout(() => setHint(null), 3500)
          return false
        }
        if (resp.documentId && resp.documentId !== docIdRef.current) {
          setDocId(resp.documentId)
          docIdRef.current = resp.documentId
        }
        if (resp.tabId && resp.tabId !== tabIdRef.current) {
          setTabId(resp.tabId)
          tabIdRef.current = resp.tabId
        }
        return true
      } catch (err) {
        setHint(err instanceof Error ? err.message.slice(0, 48) : 'Cloud save failed')
        window.setTimeout(() => setHint(null), 3500)
        return false
      }
    },
    [ensureDocument, refreshSession],
  )

  const syncPlain = useCallback(
    (plain: string) => {
      if (draftTimer.current) window.clearTimeout(draftTimer.current)
      draftTimer.current = window.setTimeout(() => {
        void saveLocalDraft(plain)
      }, 150)

      if (syncTimer.current) window.clearTimeout(syncTimer.current)
      syncTimer.current = window.setTimeout(() => {
        void flushCloudSync(plain)
      }, 500)
    },
    [flushCloudSync, saveLocalDraft],
  )

  const trackPaste = useCallback(async (pastedText: string) => {
    const m = metaRef.current
    let id = docIdRef.current
    if (!id && m) {
      id = await ensureDocument(
        m.fieldKey,
        m.hostname,
        m.label,
        m.pagePath,
        m.pageTitle,
        m.fieldIndex,
      )
    }
    if (!id) {
      setHint('Sign in to track pastes')
      window.setTimeout(() => setHint(null), 2500)
      return
    }
    try {
      const resp = await sendBg<{
        ok?: boolean
        url?: string | null
        hostname?: string | null
        error?: string
      }>({
        type: 'FORM_TRACK_PASTE',
        documentId: id,
        pastedText: pastedText.slice(0, 2000),
      })
      if (resp?.ok) {
        const host = resp.hostname || (resp.url ? 'source' : null)
        setHint(host ? `Paste logged · ${host}` : 'Paste logged to AI report')
      } else {
        setHint(resp?.error || 'Paste not logged')
      }
      window.setTimeout(() => setHint(null), 3500)
    } catch {
      setHint('Paste not logged')
      window.setTimeout(() => setHint(null), 2500)
    }
  }, [ensureDocument])

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        paragraph: false,
      }),
      FormParagraph,
      FormInsertion,
      FormDeletion,
      FormParaIdExtension,
      Placeholder.configure({
        placeholder: 'Write… gray ghost = Tab to accept (same as Jocument)',
      }),
      FormAutofillExtension.configure({
        getDocumentId: () => docIdRef.current,
        requestCompletion: async ({ documentId, prefix, suffix }) => {
          const resp = await sendBg<{
            ok?: boolean
            completion?: string | null
            quotaBlocked?: boolean
            error?: string
          }>({
            type: 'FORM_AUTOFILL_REQUEST',
            documentId,
            prefix,
            suffix,
          })
          if (resp?.quotaBlocked) {
            return { completion: null, quotaBlocked: true }
          }
          if (!resp?.ok) {
            return { completion: null, error: resp?.error }
          }
          return { completion: resp.completion ?? null }
        },
        logAcceptance: async ({ documentId, acceptedText }) => {
          await sendBg({
            type: 'FORM_AUTOFILL_ACCEPT',
            documentId,
            acceptedText,
          })
        },
        onHint: (msg) => setHint(msg),
      }),
    ],
    content: '<p></p>',
    editorProps: {
      attributes: { class: 'joc-form-prose' },
      handlePaste: (_view, event) => {
        const text = event.clipboardData?.getData('text/plain') || ''
        if (text) void trackPaste(text)
        return false
      },
    },
    onUpdate: ({ editor: ed }) => {
      const list = listPendingChanges(ed)
      setPendingCount(list.length)
      setActiveChangeIdx((i) => (list.length === 0 ? 0 : Math.min(i, list.length - 1)))
      // Sync host field as if suggestions were accepted (improved draft)
      const plain = plainTextAcceptingChanges(ed)
      postToParent({ type: 'JOCUMENT_FORM_DIRTY', text: plain })
      syncPlain(plain)
    },
  })
  editorRef.current = editor

  const applyInit = useCallback(
    async (payload: InitPayload) => {
      const pagePath = payload.pagePath || '/'
      const pageTitle = payload.pageTitle || ''
      const fieldIndex =
        typeof payload.fieldIndex === 'number' && payload.fieldIndex >= 0
          ? payload.fieldIndex
          : 0
      const pageFields = Array.isArray(payload.pageFields)
        ? payload.pageFields.filter(
            (f) => f && typeof f.fieldKey === 'string' && f.fieldKey,
          )
        : []
      const nextMeta = {
        fieldKey: payload.fieldKey,
        isEmail: payload.isEmail,
        label: payload.label,
        hostname: payload.hostname,
        pagePath,
        pageTitle,
        fieldIndex,
        pageFields,
      }
      setMeta(nextMeta)
      metaRef.current = nextMeta
      setHint(null)
      setAgentOpen(false)

      setDocId(null)
      docIdRef.current = null
      setTabId(null)
      tabIdRef.current = null

      let seed = payload.initialText || ''
      try {
        const link = await sendBg<{
          documentId?: string | null
          tabId?: string | null
          plaintext?: string | null
        }>({
          type: 'GET_FORM_DOC_LINK',
          fieldKey: payload.fieldKey,
        })
        if (link?.documentId) {
          setDocId(link.documentId)
          docIdRef.current = link.documentId
        }
        if (link?.tabId) {
          setTabId(link.tabId)
          tabIdRef.current = link.tabId
        }
        if (!seed.trim() && typeof link?.plaintext === 'string' && link.plaintext.trim()) {
          seed = link.plaintext
          postToParent({ type: 'JOCUMENT_FORM_DIRTY', text: seed })
        }
      } catch {
        /* ignore */
      }

      if (editor) {
        const html = payload.isEmail
          ? `<p>${seed
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;')}</p>`
          : plainTextToHtml(seed)
        editor.commands.setContent(html, { emitUpdate: false })
        requestAnimationFrame(() => editor.commands.focus('end'))
      }

      const signedIn = await refreshSession()
      if (signedIn) {
        const id = await ensureDocument(
          payload.fieldKey,
          payload.hostname,
          payload.label,
          pagePath,
          pageTitle,
          fieldIndex,
        )
        // Always sync — including empty fields — so blank ## sections exist
        // and pageFields can land the rest of the form in this tab.
        if (id) syncPlain(seed)
        if (id && editor && seed.trim().length >= 10) {
          editor.commands.focus('end')
          editor.view.dispatch(editor.state.tr.setMeta('formCopilotNudge', true))
        }
      } else if (seed.length > 0) {
        void saveLocalDraft(seed)
        setHint('Sign in for autofill + paste report')
      }
    },
    [editor, ensureDocument, refreshSession, saveLocalDraft, syncPlain],
  )

  useEffect(() => {
    function onMessage(ev: MessageEvent) {
      const data = ev.data
      if (!data || data.type !== 'JOCUMENT_FORM_INIT') return
      void applyInit(data as InitPayload)
    }
    window.addEventListener('message', onMessage)
    postToParent({ type: 'JOCUMENT_FORM_READY' })
    void refreshSession()
    return () => window.removeEventListener('message', onMessage)
  }, [applyInit, refreshSession])

  const plainNow = () => {
    if (!editor) return ''
    const plain = plainTextAcceptingChanges(editor)
    return meta?.isEmail ? plain.replace(/\s+/g, ' ').trim() : plain
  }

  const refreshPending = useCallback(() => {
    const list = listPendingChanges(editor)
    setPendingCount(list.length)
    setActiveChangeIdx((i) => (list.length === 0 ? 0 : Math.min(i, list.length - 1)))
    if (!editor) return
    const plain = plainTextAcceptingChanges(editor)
    postToParent({ type: 'JOCUMENT_FORM_DIRTY', text: plain })
    syncPlain(plain)
  }, [editor, syncPlain])

  const goToChange = useCallback(
    (idx: number) => {
      const list = listPendingChanges(editor)
      if (list.length === 0) return
      const next = ((idx % list.length) + list.length) % list.length
      setActiveChangeIdx(next)
      focusPendingChange(editor, list[next]!)
    },
    [editor],
  )

  const acceptActive = () => {
    const list = listPendingChanges(editor)
    const cur = list[activeChangeIdx]
    if (!cur) return
    acceptChangeByRevision(editor, cur.revisionId)
    refreshPending()
    // Stay on same index (now points at next remaining), or clamp
    requestAnimationFrame(() => {
      const next = listPendingChanges(editor)
      if (next.length > 0) {
        const idx = Math.min(activeChangeIdx, next.length - 1)
        setActiveChangeIdx(idx)
        focusPendingChange(editor, next[idx]!)
      }
    })
  }

  const rejectActive = () => {
    const list = listPendingChanges(editor)
    const cur = list[activeChangeIdx]
    if (!cur) return
    rejectChangeByRevision(editor, cur.revisionId)
    refreshPending()
    requestAnimationFrame(() => {
      const next = listPendingChanges(editor)
      if (next.length > 0) {
        const idx = Math.min(activeChangeIdx, next.length - 1)
        setActiveChangeIdx(idx)
        focusPendingChange(editor, next[idx]!)
      }
    })
  }

  const openAppUrl = async (path: string) => {
    const origin = session.appOrigin || (await resolveAppOriginFallback())
    const url = `${origin.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`
    try {
      await sendBg({ type: 'OPEN_TAB', url })
    } catch {
      // Fallback if background message fails
      try {
        chrome.tabs?.create?.({ url })
      } catch {
        window.open(url, '_blank', 'noopener,noreferrer')
      }
    }
  }

  const onDone = () => {
    if (editor && countPendingChanges(editor) > 0) {
      acceptAllFormChanges(editor)
    }
    const text = plainNow()
    if (syncTimer.current) window.clearTimeout(syncTimer.current)
    if (draftTimer.current) window.clearTimeout(draftTimer.current)
    void (async () => {
      await saveLocalDraft(text)
      // Must await cloud flush — debounced sync often hasn't fired yet on Done.
      await flushCloudSync(text)
      postToParent({ type: 'JOCUMENT_FORM_APPLY', text, close: true })
    })()
  }

  const openDocument = async () => {
    if (!meta) return
    const plain = plainNow()
    if (syncTimer.current) window.clearTimeout(syncTimer.current)
    const ok = await flushCloudSync(plain)
    if (!ok && !docIdRef.current) {
      const signedIn = await refreshSession()
      if (!signedIn) {
        await openAppUrl('/login')
        return
      }
    }
    const id = docIdRef.current
    if (!id) {
      setHint('Could not save — try again or sign in')
      window.setTimeout(() => setHint(null), 3000)
      return
    }
    const openTabId = tabIdRef.current
    const path = openTabId
      ? `/document/${id}?tab=${encodeURIComponent(openTabId)}`
      : `/document/${id}`
    await openAppUrl(path)
  }

  const toggleAgent = (e?: { stopPropagation?: () => void; preventDefault?: () => void }) => {
    e?.preventDefault?.()
    e?.stopPropagation?.()
    // Open immediately — never navigate away. Auth/doc ensure happen in the sidebar.
    setAgentOpen((o) => {
      const next = !o
      if (next) {
        void (async () => {
          const signedIn = await refreshSession()
          if (!signedIn) return
          if (meta && !docIdRef.current) {
            await ensureDocument(
              meta.fieldKey,
              meta.hostname,
              meta.label,
              meta.pagePath,
              meta.pageTitle,
              meta.fieldIndex,
            )
          }
        })()
      }
      return next
    })
  }

  const requestSignIn = () => {
    void openAppUrl('/login')
  }

  return (
    <div className={`joc-shell joc-shell-minimal${agentOpen ? ' joc-shell--agent' : ''}`}>
      <div className="joc-editor-col">
        <main className="joc-main">
          <EditorContent editor={editor} />
        </main>

        {pendingCount > 0 ? (
          <div className="joc-tc-bar">
            <button
              type="button"
              className="joc-btn ghost joc-btn-sm joc-tc-nav"
              aria-label="Previous suggestion"
              disabled={pendingCount <= 1}
              onClick={() => goToChange(activeChangeIdx - 1)}
            >
              ‹
            </button>
            <span className="joc-tc-bar__label">
              {Math.min(activeChangeIdx + 1, pendingCount)}/{pendingCount}
            </span>
            <button
              type="button"
              className="joc-btn ghost joc-btn-sm joc-tc-nav"
              aria-label="Next suggestion"
              disabled={pendingCount <= 1}
              onClick={() => goToChange(activeChangeIdx + 1)}
            >
              ›
            </button>
            <button type="button" className="joc-btn primary joc-btn-sm" onClick={acceptActive}>
              Accept
            </button>
            <button type="button" className="joc-btn ghost joc-btn-sm" onClick={rejectActive}>
              Reject
            </button>
            {pendingCount > 1 ? (
              <button
                type="button"
                className="joc-btn ghost joc-btn-sm"
                title="Accept all remaining"
                onClick={() => {
                  acceptAllFormChanges(editor)
                  refreshPending()
                }}
              >
                All ✓
              </button>
            ) : null}
          </div>
        ) : null}

        <footer className="joc-footer">
          <div className="joc-footer-left">
            <button
              type="button"
              className={`joc-btn ghost joc-btn-sm${agentOpen ? ' joc-btn-active' : ''}`}
              title="Open agent beside this field"
              onMouseDown={(e) => {
                e.preventDefault()
                e.stopPropagation()
              }}
              onClick={(e) => toggleAgent(e)}
            >
              Agent
            </button>
            {hint && <span className="joc-hint">{hint}</span>}
          </div>
          <div className="joc-footer-right">
            <button type="button" className="joc-btn ghost joc-btn-sm" onClick={() => void openDocument()}>
              Open doc
            </button>
            <button type="button" className="joc-btn primary joc-btn-sm" onClick={onDone}>
              Done
            </button>
          </div>
        </footer>
      </div>

      {agentOpen ? (
        <FormAgentErrorBoundary
          onError={(msg) => {
            setHint(`Agent error: ${msg.slice(0, 40)}`)
            window.setTimeout(() => setHint(null), 4000)
          }}
        >
          <FormAgentSidebar
            documentId={docId}
            workspaceTabId={tabId}
            fieldLabel={meta?.label || 'Form field'}
            getFieldText={plainNow}
            editorRef={editorRef}
            onEditsApplied={() => {
              refreshPending()
              requestAnimationFrame(() => {
                const list = listPendingChanges(editor)
                if (list.length === 0) return
                const idx = list.length - 1
                setActiveChangeIdx(idx)
                focusPendingChange(editor, list[idx]!)
              })
            }}
            onApplyDraft={(text) => {
              if (!editor) return
              const html = meta?.isEmail
                ? `<p>${text
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')}</p>`
                : plainTextToHtml(text)
              editor.commands.setContent(html)
              refreshPending()
            }}
            onRequestSignIn={requestSignIn}
            sendBg={sendBg}
          />
        </FormAgentErrorBoundary>
      ) : null}
    </div>
  )
}

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(
    <StrictMode>
      <FormEditorApp />
    </StrictMode>,
  )
}
