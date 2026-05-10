import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  DocxEditor,
  type DocxEditorRef,
  createEmptyDocument,
  type Document,
} from '@eigenpal/docx-js-editor'
import '@eigenpal/docx-js-editor/styles.css'
import { DocumentTabsSidebar, type DocTab } from './components/DocumentTabsSidebar'
import { IcDocsTab } from './components/DocsIcons'
import { buildOutline, type OutlineItem } from './docxOutline'
import { createDocxSmartTypingPlugin } from './docxSmartTypingPlugin'

function newTabId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `t.${Date.now()}`
}

export function DocxEditorApp() {
  const firstIdRef = useRef<string | null>(null)
  if (!firstIdRef.current) firstIdRef.current = newTabId()
  const bootstrapId = firstIdRef.current

  const editorRef = useRef<DocxEditorRef>(null)
  const activeIdRef = useRef(bootstrapId)
  const tabsRef = useRef<DocTab[]>([{ id: bootstrapId, label: 'Tab 1' }])

  const [tabs, setTabs] = useState<DocTab[]>([{ id: bootstrapId, label: 'Tab 1' }])
  const [activeId, setActiveId] = useState(bootstrapId)
  /** Single workspace title (shown in DocxEditor chrome); independent of section tabs. */
  const [documentTitle, setDocumentTitle] = useState('Untitled document')
  /** Snapshot per tab after first save or tab switch; omit = blank doc for that tab */
  const [tabBuffers, setTabBuffers] = useState<Record<string, ArrayBuffer>>({})
  const [tabsSidebarCollapsed, setTabsSidebarCollapsed] = useState(false)
  const [outlineItems, setOutlineItems] = useState<OutlineItem[]>([])
  const [outlineActiveParaId, setOutlineActiveParaId] = useState<string | null>(null)

  const outlineItemsRef = useRef<OutlineItem[]>([])
  outlineItemsRef.current = outlineItems

  /** Last-known outline per tab so switching tabs doesn’t wipe headings until the editor catches up. */
  const outlineCacheRef = useRef<Record<string, OutlineItem[]>>({})

  activeIdRef.current = activeId
  tabsRef.current = tabs

  useEffect(() => {
    document.title = documentTitle
  }, [documentTitle])

  const snapshotOutlineForLeavingTab = useCallback((tabId: string) => {
    const doc = editorRef.current?.getDocument()
    if (doc) outlineCacheRef.current[tabId] = buildOutline(doc)
    else outlineCacheRef.current[tabId] = [...outlineItemsRef.current]
  }, [])

  const syncOutlineSelection = useCallback(() => {
    const ref = editorRef.current
    if (!ref) return
    const paraId = ref.getSelectionInfo()?.paraId ?? null
    const items = outlineItemsRef.current
    setOutlineActiveParaId(
      paraId && items.some((o) => o.paraId === paraId) ? paraId : null,
    )
  }, [])

  const outlineRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cancelOutlineRefresh = useCallback(() => {
    if (outlineRefreshTimerRef.current) {
      clearTimeout(outlineRefreshTimerRef.current)
      outlineRefreshTimerRef.current = null
    }
  }, [])

  const scheduleOutlineRefresh = useCallback(
    (doc: Document) => {
      const tabId = activeIdRef.current
      cancelOutlineRefresh()
      outlineRefreshTimerRef.current = setTimeout(() => {
        outlineRefreshTimerRef.current = null
        const items = buildOutline(doc)
        outlineCacheRef.current[tabId] = items
        if (tabId === activeIdRef.current) {
          setOutlineItems(items)
          queueMicrotask(() => syncOutlineSelection())
        }
      }, 120)
    },
    [cancelOutlineRefresh, syncOutlineSelection],
  )

  useEffect(() => () => cancelOutlineRefresh(), [cancelOutlineRefresh])

  /** After tab swap, sync outline once the DocxEditor instance exposes a document model. */
  useEffect(() => {
    let cancelled = false
    let attempts = 0
    const trySync = () => {
      if (cancelled) return
      attempts += 1
      const doc = editorRef.current?.getDocument()
      if (doc) {
        const items = buildOutline(doc)
        outlineCacheRef.current[activeId] = items
        setOutlineItems(items)
        queueMicrotask(() => syncOutlineSelection())
        return
      }
      if (attempts < 40) requestAnimationFrame(trySync)
    }
    const frame = requestAnimationFrame(trySync)
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
    }
  }, [activeId, syncOutlineSelection])

  const handleOutlineSelect = useCallback((paraId: string) => {
    editorRef.current?.scrollToParaId(paraId)
    editorRef.current?.focus()
  }, [])

  const flushActiveTab = useCallback(async () => {
    const ref = editorRef.current
    const id = activeIdRef.current
    if (!ref) return
    const buf = await ref.save()
    if (buf) {
      setTabBuffers((prev) => ({ ...prev, [id]: buf }))
    }
  }, [])

  const saveDocx = useCallback(async () => {
    const ref = editorRef.current
    const id = activeIdRef.current
    if (!ref) return
    const buf = await ref.save()
    if (!buf) return
    setTabBuffers((prev) => ({ ...prev, [id]: buf }))
    const blob = new Blob([buf], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    const safe = documentTitle.replace(/[/\\?%*:|"<>]/g, '-').trim() || 'Untitled document'
    const filename = safe.toLowerCase().endsWith('.docx') ? safe : `${safe}.docx`
    const a = document.createElement('a')
    const url = URL.createObjectURL(blob)
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }, [documentTitle])

  const uploadDocx = useCallback(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept =
      '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file || !editorRef.current) return
      await editorRef.current.loadDocumentBuffer(await file.arrayBuffer())
      const stem = file.name.replace(/\.docx$/i, '').trim() || 'Untitled document'
      const aid = activeIdRef.current
      setDocumentTitle(stem)
      const buf = await editorRef.current.save()
      if (buf) setTabBuffers((prev) => ({ ...prev, [aid]: buf }))
    }
    input.click()
  }, [])

  const resetWorkspace = useCallback(() => {
    cancelOutlineRefresh()
    outlineCacheRef.current = {}
    const id = newTabId()
    firstIdRef.current = id
    setTabs([{ id, label: 'Tab 1' }])
    setDocumentTitle('Untitled document')
    setTabBuffers({})
    setOutlineItems([])
    setOutlineActiveParaId(null)
    setActiveId(id)
  }, [cancelOutlineRefresh])

  const addTab = useCallback(async () => {
    await flushActiveTab()
    cancelOutlineRefresh()
    snapshotOutlineForLeavingTab(activeIdRef.current)
    const id = newTabId()
    outlineCacheRef.current[id] = []
    setOutlineActiveParaId(null)
    setTabs((t) => [...t, { id, label: `Tab ${t.length + 1}` }])
    setActiveId(id)
    setOutlineItems([])
  }, [flushActiveTab, cancelOutlineRefresh, snapshotOutlineForLeavingTab])

  const selectTab = useCallback(
    async (id: string) => {
      if (id === activeIdRef.current) return
      await flushActiveTab()
      cancelOutlineRefresh()
      snapshotOutlineForLeavingTab(activeIdRef.current)
      setOutlineActiveParaId(null)
      setActiveId(id)
      setOutlineItems([...(outlineCacheRef.current[id] ?? [])])
    },
    [flushActiveTab, cancelOutlineRefresh, snapshotOutlineForLeavingTab],
  )

  const closeTab = useCallback(
    async (id: string) => {
      if (tabsRef.current.length <= 1) return
      cancelOutlineRefresh()
      const wasActive = id === activeIdRef.current
      if (wasActive) {
        await flushActiveTab()
        snapshotOutlineForLeavingTab(id)
      }
      delete outlineCacheRef.current[id]

      let fallbackId: string | undefined
      setTabs((prev) => {
        if (prev.length <= 1) return prev
        const nextTabs = prev.filter((t) => t.id !== id)
        fallbackId = nextTabs[0]?.id
        return nextTabs
      })
      setTabBuffers((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })

      if (wasActive && fallbackId) {
        setActiveId(fallbackId)
        setOutlineItems([...(outlineCacheRef.current[fallbackId] ?? [])])
        setOutlineActiveParaId(null)
      }
    },
    [flushActiveTab, cancelOutlineRefresh, snapshotOutlineForLeavingTab],
  )

  const renameTab = useCallback((id: string, label: string) => {
    setTabs((rows) => rows.map((t) => (t.id === id ? { ...t, label } : t)))
  }, [])

  const showWordCount = useCallback(() => {
    const pm = editorRef.current?.getEditorRef()?.getState()
    const text = pm?.doc.textContent ?? ''
    const words = text.trim() ? text.trim().split(/\s+/).length : 0
    window.alert(`Approximate word count: ${words}\nCharacters: ${text.length}`)
  }, [])

  const showShortcutHelp = useCallback(() => {
    window.alert(
      'Keyboard shortcuts:\n\n• ⌘/Ctrl+S — Save active tab as .docx\n• ⌘/Ctrl+N — New workspace (one blank tab)\n• ⇧F11 — New tab\n• ⌘/Ctrl+⇧C — Word count\n• ⌘/Ctrl+⇧/ — This help\n\nTyping shortcuts (body text):\n• * then Space, + then Space, or - then Space → bullet list\n• digits + . then Space (e.g. 1. ) → numbered list\n• -- then Space → en dash (–)\n• --- then Space → em dash (—)\n• --> → arrow (→)\n\nThe outline under the active tab lists headings (Heading 1–9 styles). Click a heading to jump.',
    )
  }, [])

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('tab')
    if (q && tabsRef.current.some((t) => t.id === q)) setActiveId(q)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-time URL bootstrap
  }, [])

  useEffect(() => {
    const u = new URL(window.location.href)
    u.searchParams.set('tab', activeId)
    window.history.replaceState(null, '', u.toString())
  }, [activeId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return

      if (e.key === 'F11' && e.shiftKey) {
        e.preventDefault()
        void addTab()
        return
      }

      if (!(e.metaKey || e.ctrlKey)) return

      const k = e.key.toLowerCase()

      if (k === 's') {
        e.preventDefault()
        void saveDocx()
        return
      }

      if (k === 'n') {
        e.preventDefault()
        resetWorkspace()
        return
      }

      if (e.shiftKey && k === 'c') {
        e.preventDefault()
        showWordCount()
        return
      }

      if (e.shiftKey && (e.key === '?' || e.key === '/')) {
        e.preventDefault()
        showShortcutHelp()
        return
      }
    }

    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [addTab, resetWorkspace, saveDocx, showShortcutHelp, showWordCount])

  const hasBuffer = tabBuffers[activeId] !== undefined
  const emptySeed = useMemo(() => createEmptyDocument(), [activeId])

  const docxExternalPlugins = useMemo(() => [createDocxSmartTypingPlugin()], [])

  return (
    <div className="docs-shell">
      <div className="docs-body docs-body--docx">
        <div className="docx-workspace docx-workspace--integrated">
          <div className="docx-app-toolbar docx-app-toolbar--full">
            <button type="button" onClick={uploadDocx}>
              Upload .docx
            </button>
            <button type="button" onClick={() => void saveDocx()}>
              Save .docx
            </button>
            <button type="button" onClick={showShortcutHelp}>
              Shortcuts
            </button>
          </div>

          <div className="docx-editor-body">
            <div className="docx-editor-column">
              <DocxEditor
                key={activeId}
                ref={editorRef}
                {...(hasBuffer
                  ? { documentBuffer: tabBuffers[activeId] }
                  : { document: emptySeed })}
                author="You"
                documentName={documentTitle}
                onDocumentNameChange={setDocumentTitle}
                showOutline={false}
                showOutlineButton={false}
                onChange={(doc) => scheduleOutlineRefresh(doc)}
                onSelectionChange={() => {
                  queueMicrotask(() => syncOutlineSelection())
                }}
                externalPlugins={docxExternalPlugins}
                style={{ flex: 1, minHeight: 0, width: '100%' }}
                editorLeftPanel={
                  tabsSidebarCollapsed ? (
                    <button
                      type="button"
                      className="docx-tabs-pill"
                      title="Show sections"
                      aria-label={`Show sections (${tabs.length})`}
                      aria-expanded={false}
                      onClick={() => setTabsSidebarCollapsed(false)}
                    >
                      <span className="docx-tabs-pill__icon" aria-hidden>
                        <IcDocsTab />
                      </span>
                      <span className="docx-tabs-pill__count">{tabs.length}</span>
                    </button>
                  ) : (
                    <DocumentTabsSidebar
                      embedded
                      railTitle="Sections"
                      collapsed={false}
                      onToggleCollapsed={() => setTabsSidebarCollapsed(true)}
                      tabs={tabs}
                      activeId={activeId}
                      activeTabKey={activeId}
                      onSelect={(id) => void selectTab(id)}
                      onAdd={() => void addTab()}
                      onRename={renameTab}
                      onCloseTab={(id) => void closeTab(id)}
                      outlineItems={outlineItems}
                      outlineActiveParaId={outlineActiveParaId}
                      onOutlineSelect={handleOutlineSelect}
                    />
                  )
                }
                editorLeftPanelReservePx={tabsSidebarCollapsed ? 52 : 292}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
