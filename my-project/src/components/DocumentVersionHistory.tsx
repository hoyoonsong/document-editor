import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  loadRevisionCheckpointBody,
  listRevisionCheckpoints,
  nameDocumentRevision,
  type RevisionCheckpointRow,
} from '../lib/documentRevisions'
import { bodyJsonHasEditorContent } from '../documentBodySync'
import {
  buildVersionChangeSummary,
  dedupeCheckpointsByHash,
  formatVersionTime,
  groupVersionsByDate,
  groupVersionsByTimeCluster,
  type DiffSegment,
  versionListLabel,
} from '../lib/versionHistoryDiff'
import type { Json } from '../types/database'

type DocumentVersionHistoryProps = {
  documentId: string
  onRestore: (checkpoint: RevisionCheckpointRow) => void
  /** Fallback for “Current version” when DB/Storage row is not populated yet. */
  getLiveBody?: () => Json | null
}

type VersionEntry = RevisionCheckpointRow & {
  isCurrent: boolean
}

function HighlightedDiffPreview({
  segments,
  highlight,
}: {
  segments: DiffSegment[]
  highlight: boolean
}) {
  if (segments.length === 0) {
    return <p className="doc-version-history__diff-none">No text in this version.</p>
  }
  return (
    <p className="doc-version-history__doc-preview-text">
      {segments.map((seg, i) => {
        if (!highlight || seg.type === 'equal') {
          return <span key={i}>{seg.text}</span>
        }
        if (seg.type === 'added') {
          return (
            <mark key={i} className="doc-version-history__hl-add">
              {seg.text}
            </mark>
          )
        }
        return (
          <mark key={i} className="doc-version-history__hl-del">
            {seg.text}
          </mark>
        )
      })}
    </p>
  )
}

function VersionPreviewPane({
  selected,
  prevBody,
  body,
  loading,
  loadError,
  highlightChanges,
}: {
  selected: VersionEntry | null
  prevBody: Json | null
  body: Json | null
  loading: boolean
  loadError: string | null
  highlightChanges: boolean
}) {
  const summary = useMemo(() => {
    if (!body) return null
    return buildVersionChangeSummary(prevBody, body)
  }, [prevBody, body])

  if (!selected) {
    return (
      <div className="doc-version-history__preview-pane doc-version-history__preview-pane--empty">
        <p>Select a version to preview.</p>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="doc-version-history__preview-pane doc-version-history__preview-pane--empty">
        <p>Loading preview…</p>
      </div>
    )
  }

  if (!body) {
    return (
      <div className="doc-version-history__preview-pane doc-version-history__preview-pane--empty">
        <p>{loadError ?? 'Could not load this version.'}</p>
        {selected?.isCurrent ? (
          <p className="doc-version-history__muted">
            Save or edit the document once to refresh the current version preview.
          </p>
        ) : null}
      </div>
    )
  }

  const changeLabel = versionListLabel(summary?.changeCount ?? 0, selected.isCurrent)

  return (
    <div className="doc-version-history__preview-pane">
      <div className="doc-version-history__preview-head">
        <span className="doc-version-history__preview-time">
          {formatVersionTime(selected.created_at)}
        </span>
        {summary && summary.changeCount > 0 ? (
          <span className="doc-version-history__preview-badge">
            {changeLabel}
          </span>
        ) : (
          <span className="doc-version-history__preview-badge">{changeLabel}</span>
        )}
      </div>
      <div
        className="doc-version-history__doc-preview"
        role="document"
        aria-label="Document preview with changes highlighted"
      >
        <HighlightedDiffPreview
          segments={summary?.segments ?? []}
          highlight={highlightChanges && !selected.isCurrent}
        />
      </div>
    </div>
  )
}

export function DocumentVersionHistory({
  documentId,
  onRestore,
  getLiveBody,
}: DocumentVersionHistoryProps) {
  const [rows, setRows] = useState<RevisionCheckpointRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [restoringRev, setRestoringRev] = useState<number | null>(null)
  const [selectedRev, setSelectedRev] = useState<number | null>(null)
  const [previewBody, setPreviewBody] = useState<Json | null>(null)
  const [previewPrevBody, setPreviewPrevBody] = useState<Json | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [highlightChanges, setHighlightChanges] = useState(true)
  const [namedOnly, setNamedOnly] = useState(false)
  const [expandedClusters, setExpandedClusters] = useState<Record<string, boolean>>(
    {},
  )
  const [naming, setNaming] = useState(false)
  const [nameDraft, setNameDraft] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const { rows: list, error: err } = await listRevisionCheckpoints(
      documentId,
      80,
      namedOnly,
    )
    const deduped = dedupeCheckpointsByHash(list)
    setRows(deduped)
    setError(err ?? null)
    setLoading(false)
    setSelectedRev((prev) => {
      if (prev != null && deduped.some((r) => r.revision === prev)) return prev
      return deduped[0]?.revision ?? null
    })
  }, [documentId, namedOnly])

  useEffect(() => {
    void load()
  }, [load])

  const entries: VersionEntry[] = useMemo(
    () =>
      rows.map((row, i) => ({
        ...row,
        isCurrent: i === 0,
        is_named: row.is_named ?? false,
        display_name: row.display_name ?? null,
      })),
    [rows],
  )

  const selected = useMemo(
    () => entries.find((e) => e.revision === selectedRev) ?? null,
    [entries, selectedRev],
  )

  const dateGroups = useMemo(() => groupVersionsByDate(entries), [entries])

  useEffect(() => {
    if (!selected) {
      setPreviewBody(null)
      setPreviewPrevBody(null)
      setPreviewError(null)
      return
    }
    let cancelled = false
    setPreviewLoading(true)
    setPreviewError(null)
    void (async () => {
      if (selected.isCurrent && getLiveBody) {
        const live = getLiveBody()
        if (bodyJsonHasEditorContent(live)) {
          if (cancelled) return
          const idx = entries.findIndex((e) => e.revision === selected.revision)
          const older = idx >= 0 ? entries[idx + 1] : undefined
          let prevBody: Json | null = null
          if (older) {
            const prevRes = await loadRevisionCheckpointBody(
              documentId,
              older.revision,
              older.storage_path,
            )
            prevBody = prevRes.body
          }
          setPreviewBody(live)
          setPreviewPrevBody(
            prevBody && bodyJsonHasEditorContent(prevBody) ? prevBody : null,
          )
          setPreviewError(null)
          setPreviewLoading(false)
          return
        }
      }

      const idx = entries.findIndex((e) => e.revision === selected.revision)
      const older = idx >= 0 ? entries[idx + 1] : undefined
      const [cur, prev] = await Promise.all([
        loadRevisionCheckpointBody(
          documentId,
          selected.revision,
          selected.storage_path,
        ),
        older
          ? loadRevisionCheckpointBody(
              documentId,
              older.revision,
              older.storage_path,
            )
          : Promise.resolve({ body: null as Json | null, error: undefined }),
      ])
      if (cancelled) return
      setPreviewBody(cur.body)
      setPreviewPrevBody(
        prev.body && bodyJsonHasEditorContent(prev.body) ? prev.body : null,
      )
      setPreviewError(cur.error ?? null)
      setPreviewLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [selected, entries, documentId, getLiveBody])

  const toggleCluster = (key: string) => {
    setExpandedClusters((c) => ({ ...c, [key]: !c[key] }))
  }

  const submitName = async () => {
    if (!selected || !nameDraft.trim()) return
    const { ok, error: err } = await nameDocumentRevision({
      documentId,
      revision: selected.revision,
      displayName: nameDraft.trim(),
    })
    if (!ok) {
      setError(err ?? 'Could not name version')
      return
    }
    setNaming(false)
    setNameDraft('')
    void load()
  }

  if (loading) {
    return <p className="doc-version-history__muted">Loading version history…</p>
  }

  if (error && entries.length === 0) {
    return (
      <p className="doc-version-history__error" role="alert">
        Could not load version history: {error}
      </p>
    )
  }

  if (entries.length === 0) {
    return (
      <div>
        <p className="doc-version-history__muted">
          {namedOnly
            ? 'No named versions yet. Select a version and use Name this version.'
            : 'No versions yet. Versions are saved about once per minute while you edit, when you make a large change, or when you leave the document.'}
        </p>
        <label className="doc-version-history__filter">
          <input
            type="checkbox"
            checked={namedOnly}
            onChange={(e) => setNamedOnly(e.target.checked)}
          />
          Only show named versions
        </label>
      </div>
    )
  }

  return (
    <div className="doc-version-history">
      <aside className="doc-version-history__sidebar" aria-label="Version list">
        <label className="doc-version-history__filter">
          <input
            type="checkbox"
            checked={namedOnly}
            onChange={(e) => setNamedOnly(e.target.checked)}
          />
          Only show named versions
        </label>
        {dateGroups.map((group) => (
          <section key={group.label} className="doc-version-history__group">
            <h3 className="doc-version-history__group-title">{group.label}</h3>
            {groupVersionsByTimeCluster(group.items).map((cluster) => {
              const expanded =
                !cluster.expandable || expandedClusters[cluster.key] === true
              const showList = expanded || !cluster.expandable
              return (
                <div key={cluster.key} className="doc-version-history__cluster">
                  {cluster.expandable ? (
                    <button
                      type="button"
                      className="doc-version-history__cluster-toggle"
                      aria-expanded={expanded}
                      onClick={() => toggleCluster(cluster.key)}
                    >
                      <span className="doc-version-history__cluster-chevron">
                        {expanded ? '▾' : '▸'}
                      </span>
                      {cluster.label}
                      <span className="doc-version-history__cluster-count">
                        {cluster.items.length} versions
                      </span>
                    </button>
                  ) : null}
                  {showList ? (
                    <ul className="doc-version-history__list">
                      {cluster.items.map((row) => {
                        const isActive = row.revision === selectedRev
                        const sublabel = row.isCurrent
                          ? 'Current version'
                          : row.display_name?.trim() ||
                            row.preview_text?.trim() ||
                            'Edited version'
                        return (
                          <li key={row.revision}>
                            <button
                              type="button"
                              className={`doc-version-history__row${isActive ? ' doc-version-history__row--active' : ''}`}
                              onClick={() => setSelectedRev(row.revision)}
                            >
                              <span className="doc-version-history__row-time">
                                {formatVersionTime(row.created_at)}
                              </span>
                              <span className="doc-version-history__row-label">
                                {sublabel}
                                {row.is_named ? (
                                  <span
                                    className="doc-version-history__named-pin"
                                    title="Named version"
                                  >
                                    ★
                                  </span>
                                ) : null}
                              </span>
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  ) : null}
                </div>
              )
            })}
          </section>
        ))}
      </aside>
      <div className="doc-version-history__main">
        <VersionPreviewPane
          selected={selected}
          prevBody={previewPrevBody}
          body={previewBody}
          loading={previewLoading}
          loadError={previewError}
          highlightChanges={highlightChanges}
        />
        <div className="doc-version-history__footer">
          <label className="doc-version-history__filter doc-version-history__filter--inline">
            <input
              type="checkbox"
              checked={highlightChanges}
              onChange={(e) => setHighlightChanges(e.target.checked)}
            />
            Highlight changes
          </label>
          <div className="doc-version-history__footer-actions">
            {selected && !naming ? (
              <button
                type="button"
                className="doc-version-history__link-btn"
                onClick={() => {
                  setNaming(true)
                  setNameDraft(selected.display_name ?? '')
                }}
              >
                Name this version
              </button>
            ) : null}
            {naming ? (
              <div className="doc-version-history__name-form">
                <input
                  type="text"
                  value={nameDraft}
                  maxLength={120}
                  placeholder="Version name"
                  onChange={(e) => setNameDraft(e.target.value)}
                />
                <button type="button" onClick={() => void submitName()}>
                  Save
                </button>
                <button
                  type="button"
                  className="doc-version-history__link-btn"
                  onClick={() => setNaming(false)}
                >
                  Cancel
                </button>
              </div>
            ) : null}
            {selected && !selected.isCurrent ? (
              <button
                type="button"
                className="doc-version-history__restore-primary"
                disabled={restoringRev != null || !selected.storage_path}
                onClick={() => {
                  setRestoringRev(selected.revision)
                  onRestore(selected)
                  setRestoringRev(null)
                }}
              >
                {restoringRev === selected.revision
                  ? 'Restoring…'
                  : 'Restore this version'}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
