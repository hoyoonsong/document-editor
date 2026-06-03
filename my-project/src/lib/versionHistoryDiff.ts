import { plainTextFromDocBodyJson } from '../documentBodySync'
import type { Json } from '../types/database'

const PREVIEW_MAX_CHARS = 12_000
const SNIPPET_MAX_CHARS = 72

export type DiffSegment =
  | { type: 'equal'; text: string }
  | { type: 'added'; text: string }
  | { type: 'removed'; text: string }

/** One-line label for the version list (not the full document). */
export function versionListLabel(
  changeCount: number,
  isCurrent: boolean,
): string {
  if (isCurrent) return 'Current version'
  if (changeCount <= 0) return 'No text changes'
  if (changeCount === 1) return '1 edit'
  return `${changeCount} edits`
}

export function plainTextFromBodyJson(body: Json | null): string {
  return plainTextFromDocBodyJson(body).replace(/\s+/g, ' ').trim()
}

function tokenizeWords(text: string): string[] {
  if (!text) return []
  return text.split(/(\s+)/).filter((t) => t.length > 0)
}

function lcsTable(a: string[], b: string[]): number[][] {
  const n = a.length
  const m = b.length
  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    Array(m + 1).fill(0),
  )
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  return dp
}

/** Inline diff segments (equal / added / removed) for Google-style highlight preview. */
export function buildInlineDiffSegments(
  prev: string,
  next: string,
  maxTokens = 4_000,
): DiffSegment[] {
  const a = tokenizeWords(prev).slice(0, maxTokens)
  const b = tokenizeWords(next).slice(0, maxTokens)
  const dp = lcsTable(a, b)
  const raw: DiffSegment[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      raw.push({ type: 'equal', text: a[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ type: 'removed', text: a[i] })
      i++
    } else {
      raw.push({ type: 'added', text: b[j] })
      j++
    }
  }
  while (i < a.length) {
    raw.push({ type: 'removed', text: a[i++] })
  }
  while (j < b.length) {
    raw.push({ type: 'added', text: b[j++] })
  }

  const merged: DiffSegment[] = []
  for (const seg of raw) {
    const last = merged[merged.length - 1]
    if (last && last.type === seg.type) {
      last.text += seg.text
    } else {
      merged.push({ ...seg })
    }
  }
  return merged
}

/** Lightweight word diff for counts and snippets. */
export function diffWordSpans(
  prev: string,
  next: string,
): { added: string[]; removed: string[] } {
  const segments = buildInlineDiffSegments(prev, next)
  const added: string[] = []
  const removed: string[] = []
  for (const s of segments) {
    if (s.type === 'added') added.push(s.text)
    if (s.type === 'removed') removed.push(s.text)
  }
  return { added, removed }
}

export function truncateForSnippet(text: string, max = SNIPPET_MAX_CHARS): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  return `${t.slice(0, max)}…`
}

export function buildVersionChangeSummary(
  prevBody: Json | null,
  nextBody: Json | null,
): {
  changeCount: number
  listHint: string
  previewPlain: string
  addedSnippet: string
  removedSnippet: string
  segments: DiffSegment[]
} {
  const prev = plainTextFromBodyJson(prevBody)
  const next = plainTextFromBodyJson(nextBody)
  const segments = buildInlineDiffSegments(prev, next)
  const { added, removed } = diffWordSpans(prev, next)
  const changeCount = added.length + removed.length
  const addedSnippet = truncateForSnippet(added.join(''))
  const removedSnippet = truncateForSnippet(removed.join(''))
  let listHint = versionListLabel(changeCount, false)
  if (changeCount > 0 && addedSnippet) {
    listHint = addedSnippet.length > 40 ? `${addedSnippet.slice(0, 40)}…` : addedSnippet
  }
  const previewPlain =
    next.length > PREVIEW_MAX_CHARS
      ? `${next.slice(0, PREVIEW_MAX_CHARS)}…`
      : next
  return {
    changeCount,
    listHint,
    previewPlain,
    addedSnippet,
    removedSnippet,
    segments,
  }
}

/** Drop checkpoints with identical content (keep newest per hash). */
export function dedupeCheckpointsByHash<
  T extends { body_hash: string | null; revision: number },
>(rows: T[]): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const row of rows) {
    const h = row.body_hash ?? `rev-${row.revision}`
    if (seen.has(h)) continue
    seen.add(h)
    out.push(row)
  }
  return out
}

export type VersionDateGroup<T> = {
  label: string
  items: T[]
}

export function groupVersionsByDate<T extends { created_at: string }>(
  rows: T[],
  now = new Date(),
): VersionDateGroup<T>[] {
  const todayStart = new Date(now)
  todayStart.setHours(0, 0, 0, 0)
  const yesterdayStart = new Date(todayStart)
  yesterdayStart.setDate(yesterdayStart.getDate() - 1)

  const buckets = new Map<string, T[]>()
  const order: string[] = []

  for (const row of rows) {
    const d = new Date(row.created_at)
    let label: string
    if (d >= todayStart) label = 'Today'
    else if (d >= yesterdayStart) label = 'Yesterday'
    else {
      label = d.toLocaleDateString(undefined, {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      })
    }
    if (!buckets.has(label)) {
      buckets.set(label, [])
      order.push(label)
    }
    buckets.get(label)!.push(row)
  }

  return order.map((label) => ({ label, items: buckets.get(label)! }))
}

/** Google Docs clusters multiple saves in the same editing window (expandable). */
export type VersionTimeCluster<T extends { created_at: string }> = {
  key: string
  label: string
  items: T[]
  expandable: boolean
}

const CLUSTER_GAP_MS = 2 * 60 * 1000

export function groupVersionsByTimeCluster<T extends { created_at: string }>(
  rows: T[],
): VersionTimeCluster<T>[] {
  if (rows.length === 0) return []
  const sorted = [...rows].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  )
  const clusters: VersionTimeCluster<T>[] = []
  let batch: T[] = [sorted[0]]

  const flush = () => {
    if (batch.length === 0) return
    const newest = batch[0]
    const oldest = batch[batch.length - 1]
    const tNew = new Date(newest.created_at)
    const tOld = new Date(oldest.created_at)
    const label =
      batch.length === 1
        ? formatVersionClock(tNew)
        : `${formatVersionClock(tOld)} – ${formatVersionClock(tNew)}`
    clusters.push({
      key: `${newest.created_at}-${batch.length}`,
      label,
      items: batch,
      expandable: batch.length > 1,
    })
    batch = []
  }

  for (let k = 1; k < sorted.length; k++) {
    const prevT = new Date(sorted[k - 1].created_at).getTime()
    const curT = new Date(sorted[k].created_at).getTime()
    if (prevT - curT <= CLUSTER_GAP_MS) {
      batch.push(sorted[k])
    } else {
      flush()
      batch = [sorted[k]]
    }
  }
  flush()
  return clusters
}

function formatVersionClock(d: Date): string {
  return d.toLocaleString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function formatVersionTime(iso: string): string {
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
