import { useCallback, useEffect, useRef, useState } from 'react'
import type { DocxEditorRef } from '@eigenpal/docx-js-editor'
import type { AiQuota } from '../lib/aiUsageLimits'
import { fetchAutofillQuotaRpc } from '../lib/aiQuota'
import {
  addManualStyleSample,
  listStyleSampleOptions,
  loadDocumentAiContext,
  saveDocumentAutofillPrompt,
  saveDocumentStyleSampleId,
  upsertDocumentStyleSample,
  type StyleSampleOption,
} from '../lib/autofillSettings'

type Props = {
  documentId: string
  userId: string
  documentTitle: string
  editorRef: React.RefObject<DocxEditorRef | null>
  onAutofillQuotaChange: (quota: AiQuota) => void
}

function sampleLabel(s: StyleSampleOption): string {
  const title = s.title?.trim() || 'Writing sample'
  if (s.source === 'document') return `${title} (doc)`
  if (s.source === 'google_drive') return `${title} (Drive)`
  return title
}

function pickDefaultSampleId(samples: StyleSampleOption[]): string | null {
  const manual = samples.find((s) => s.source === 'manual')
  if (manual) return manual.id
  return samples[0]?.id ?? null
}

export function AutofillContextPanel({
  documentId,
  userId,
  documentTitle,
  editorRef,
  onAutofillQuotaChange,
}: Props) {
  const [prompt, setPrompt] = useState('')
  const [samples, setSamples] = useState<StyleSampleOption[]>([])
  const [activeSampleId, setActiveSampleId] = useState<string>('')
  const [showAddSample, setShowAddSample] = useState(false)
  const [newSampleText, setNewSampleText] = useState('')
  const [busy, setBusy] = useState(false)
  const promptTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const reload = useCallback(async () => {
    const [ctx, list] = await Promise.all([
      loadDocumentAiContext(documentId),
      listStyleSampleOptions(userId),
    ])
    setSamples(list)
    setPrompt(ctx.prompt)
    let sampleId = ctx.styleSampleId ?? ''
    if (!sampleId && list.length > 0) {
      sampleId = pickDefaultSampleId(list) ?? ''
    }
    setActiveSampleId(sampleId)
    if (sampleId && sampleId !== ctx.styleSampleId) {
      void saveDocumentStyleSampleId(documentId, sampleId)
    }
  }, [documentId, userId])

  useEffect(() => {
    void reload()
  }, [reload])

  useEffect(() => {
    void fetchAutofillQuotaRpc().then((q) => {
      if (q) onAutofillQuotaChange(q)
    })
  }, [onAutofillQuotaChange])

  const schedulePromptSave = (text: string) => {
    if (promptTimer.current) clearTimeout(promptTimer.current)
    promptTimer.current = setTimeout(() => {
      promptTimer.current = null
      void saveDocumentAutofillPrompt(documentId, text)
    }, 600)
  }

  const handlePromptChange = (value: string) => {
    setPrompt(value)
    schedulePromptSave(value)
  }

  const handleSampleChange = async (sampleId: string) => {
    setActiveSampleId(sampleId)
    await saveDocumentStyleSampleId(documentId, sampleId || null)
  }

  const handleAddSample = async () => {
    if (!newSampleText.trim()) return
    setBusy(true)
    const result = await addManualStyleSample({
      userId,
      title: 'Writing sample',
      excerptText: newSampleText,
    })
    setBusy(false)
    if (!result.ok || !result.id) return
    setNewSampleText('')
    setShowAddSample(false)
    await reload()
    setActiveSampleId(result.id)
    await saveDocumentStyleSampleId(documentId, result.id)
  }

  const handleUseDocumentText = async () => {
    setBusy(true)
    let excerpt = ''
    try {
      const view = editorRef.current?.getEditorRef?.()?.getView?.()
      if (view) {
        excerpt = view.state.doc.textBetween(0, view.state.doc.content.size, '\n')
      }
    } catch {
      excerpt = ''
    }
    const result = await upsertDocumentStyleSample({
      userId,
      documentId,
      title: documentTitle,
      excerptText: excerpt,
    })
    setBusy(false)
    if (!result.ok || !result.id) return
    await reload()
    setActiveSampleId(result.id)
    await saveDocumentStyleSampleId(documentId, result.id)
  }

  return (
    <div className="doc-ai-context-bar">
      <label className="doc-ai-context-bar__label">
        Assignment / task
        <textarea
          className="doc-ai-context-bar__prompt"
          rows={2}
          value={prompt}
          onChange={(e) => handlePromptChange(e.target.value)}
          placeholder="What are you writing? e.g. Cover letter for a PM role at Acme."
        />
      </label>

      <div className="doc-ai-context-bar__row">
        <label className="doc-ai-context-bar__style-label">
          Style
          <select
            className="doc-ai-context-bar__select"
            value={activeSampleId}
            onChange={(e) => void handleSampleChange(e.target.value)}
            disabled={samples.length === 0 && !showAddSample}
          >
            {samples.length === 0 ? (
              <option value="">Current document only</option>
            ) : (
              <>
                <option value="">Current document only</option>
                {samples.map((s) => (
                  <option key={s.id} value={s.id}>
                    {sampleLabel(s)}
                  </option>
                ))}
              </>
            )}
          </select>
        </label>
        <button
          type="button"
          className="doc-ai-context-bar__link-btn"
          onClick={() => setShowAddSample((v) => !v)}
        >
          {showAddSample ? 'Cancel' : '+ Paste sample'}
        </button>
        <button
          type="button"
          className="doc-ai-context-bar__link-btn"
          onClick={() => void handleUseDocumentText()}
          disabled={busy}
        >
          From doc
        </button>
      </div>

      {showAddSample ? (
        <div className="doc-ai-context-bar__add">
          <textarea
            className="doc-ai-context-bar__prompt"
            rows={2}
            value={newSampleText}
            onChange={(e) => setNewSampleText(e.target.value)}
            placeholder="Paste a writing sample…"
          />
          <button
            type="button"
            className="doc-ai-context-bar__link-btn"
            onClick={() => void handleAddSample()}
            disabled={busy || !newSampleText.trim()}
          >
            Save sample
          </button>
        </div>
      ) : null}

      <div className="doc-ai-context-bar__hint-row">
        <span className="doc-ai-context-bar__hint">Tab accept · Esc dismiss</span>
      </div>
    </div>
  )
}
