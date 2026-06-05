import { useEffect, useState } from 'react'
import {
  listStyleSampleOptions,
  loadDocumentAiContext,
  type StyleSampleOption,
} from '../lib/autofillSettings'
import { useAuth } from '../auth/AuthProvider'

type Props = {
  documentId: string
}

function sampleLabel(s: StyleSampleOption): string {
  const title = s.title?.trim() || 'Writing sample'
  if (s.source === 'document') return `${title} (document)`
  if (s.source === 'google_drive') return `${title} (Drive)`
  return title
}

export function ReportAutofillContext({ documentId }: Props) {
  const { user } = useAuth()
  const [prompt, setPrompt] = useState('')
  const [sample, setSample] = useState<StyleSampleOption | null>(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (!documentId || !user?.id) return
    let cancelled = false
    void (async () => {
      const [ctx, samples] = await Promise.all([
        loadDocumentAiContext(documentId),
        listStyleSampleOptions(user.id),
      ])
      if (cancelled) return
      setPrompt(ctx.prompt.trim())
      const match = ctx.styleSampleId
        ? samples.find((s) => s.id === ctx.styleSampleId) ?? null
        : null
      setSample(match)
      setLoaded(true)
    })()
    return () => {
      cancelled = true
    }
  }, [documentId, user?.id])

  if (!loaded) {
    return <p className="report-autofill-context__loading">Loading autofill context…</p>
  }

  const hasContent = prompt.length > 0 || sample != null

  if (!hasContent) {
    return (
      <p className="report-autofill-context__empty">
        No autofill context was set for this document.
      </p>
    )
  }

  return (
    <div className="report-autofill-context">
      <div className="report-autofill-context__body">
        {prompt ? (
          <div className="report-autofill-context__block">
            <h3 className="report-autofill-context__label">Task prompt</h3>
            <p className="report-autofill-context__text">{prompt}</p>
          </div>
        ) : null}
        {sample ? (
          <div className="report-autofill-context__block">
            <h3 className="report-autofill-context__label">Writing sample</h3>
            <p className="report-autofill-context__sample-name">
              {sampleLabel(sample)}
            </p>
            {sample.excerpt_text.trim() ? (
              <p className="report-autofill-context__text report-autofill-context__text--excerpt">
                {sample.excerpt_text.trim()}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
