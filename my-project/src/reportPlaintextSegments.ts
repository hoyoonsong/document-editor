export type PlainSegment = { text: string; flagged: boolean }

type FlagLike = {
  kind: string
  created_at: string
  payload: unknown
}

function snippetsFromPayload(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return []
  const p = payload as Record<string, unknown>
  const meta = p.meta
  if (!meta || typeof meta !== 'object') return []
  const m = meta as Record<string, unknown>
  const many = m.insertedTextPreviews
  if (Array.isArray(many)) {
    return many.filter((v): v is string => typeof v === 'string' && v.length > 0)
  }
  const s = m.insertedTextPreview
  return typeof s === 'string' && s.length > 0 ? [s] : []
}

const PASTE_KINDS = new Set(['external_paste', 'clipboard_paste'])

/**
 * Split `plain` into typed vs external-paste spans using stored `insertedTextPreview`
 * snippets (chronological, greedy from left). Best-effort: overlapping pastes may
 * miss if previews repeat or truncate.
 */
export function buildPlaintextSegments(
  plain: string,
  events: FlagLike[],
): PlainSegment[] {
  if (!plain) return []

  const ranges: { start: number; end: number }[] = []
  const asc = [...events].sort(
    (a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  )

  let searchFrom = 0
  for (const ev of asc) {
    if (!PASTE_KINDS.has(ev.kind)) continue
    for (const snip of snippetsFromPayload(ev.payload)) {
      const idx = plain.indexOf(snip, searchFrom)
      if (idx === -1) continue
      const end = idx + snip.length
      ranges.push({ start: idx, end })
      searchFrom = end
    }
  }

  ranges.sort((a, b) => a.start - b.start)
  const merged: { start: number; end: number }[] = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (!last || r.start > last.end) merged.push({ ...r })
    else last.end = Math.max(last.end, r.end)
  }

  const out: PlainSegment[] = []
  let pos = 0
  for (const r of merged) {
    if (r.start > pos) out.push({ text: plain.slice(pos, r.start), flagged: false })
    out.push({ text: plain.slice(r.start, r.end), flagged: true })
    pos = r.end
  }
  if (pos < plain.length) out.push({ text: plain.slice(pos), flagged: false })
  return out.length > 0 ? out : [{ text: plain, flagged: false }]
}
