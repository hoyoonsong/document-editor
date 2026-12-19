import { useMemo } from 'react'
import {
  friendlySiteLabel,
  isAiAssistSourceUrl,
  sourceFromFlaggedEvent,
  type FlaggedEventSourceRow,
} from '../pasteSource'

type FlagLike = FlaggedEventSourceRow & {
  kind: string
  created_at: string
}

const PASTE_KINDS = new Set(['external_paste', 'clipboard_paste'])

type SourceEntry = {
  url: string
  label: string
  count: number
  lastAt: string
  ai: boolean
}

export function ReportPasteSources({
  events,
  activeSourceUrls,
}: {
  events: FlagLike[]
  /** When set, only list sources that still appear as highlights in the document. */
  activeSourceUrls?: Set<string>
}) {
  const sources = useMemo(() => {
    const map = new Map<string, SourceEntry>()
    for (const ev of events) {
      if (!PASTE_KINDS.has(ev.kind)) continue
      const url = sourceFromFlaggedEvent(ev)
      if (!url) continue
      if (activeSourceUrls && !activeSourceUrls.has(url)) continue
      const cur = map.get(url)
      if (cur) {
        cur.count += 1
        if (ev.created_at > cur.lastAt) cur.lastAt = ev.created_at
      } else {
        map.set(url, {
          url,
          label: friendlySiteLabel(url),
          count: 1,
          lastAt: ev.created_at,
          ai: isAiAssistSourceUrl(url),
        })
      }
    }
    return [...map.values()].sort((a, b) => {
      if (a.ai !== b.ai) return a.ai ? -1 : 1
      return new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime()
    })
  }, [activeSourceUrls, events])

  if (sources.length === 0) return null

  return (
    <aside className="report-paste-sources" aria-label="Paste sources">
      <h2 className="report-paste-sources__title">Paste sources</h2>
      <p className="report-paste-sources__hint">
        Red marks AI chat sources; amber marks other external pastes. Hover
        highlighted text for the label; click to open the page.
      </p>
      <ul className="report-paste-sources__list">
        {sources.map((s) => (
          <li key={s.url}>
            <a
              className={`report-paste-sources__link${
                s.ai
                  ? ' report-paste-sources__link--ai'
                  : ' report-paste-sources__link--external'
              }`}
              href={s.url}
              target="_blank"
              rel="noreferrer noopener"
              title={s.url}
            >
              {s.label}
            </a>
            <span className="report-paste-sources__meta">
              {s.count} paste{s.count === 1 ? '' : 's'}
              {s.ai ? ' · AI' : ''}
            </span>
          </li>
        ))}
      </ul>
    </aside>
  )
}
