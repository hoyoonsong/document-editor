/**
 * Form-copilot page documents: one workspace tab per page, with each input
 * field as a ## heading section so fields don't overwrite each other.
 */

export type FormPageFieldSection = {
  fieldKey: string
  label: string
  text: string
  order: number
}

const HEADING_RE = /^##\s+(.+?)\s*$/

/** Build human-readable page body from per-field sections. */
export function buildFormPagePlain(sections: FormPageFieldSection[]): string {
  const sorted = [...sections].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order
    return a.fieldKey.localeCompare(b.fieldKey)
  })
  if (sorted.length === 0) return ''
  const baseOf = (label: string) =>
    (label || 'Field').replace(/\s+/g, ' ').replace(/\s*\(\d+\)\s*$/, '').trim() ||
    'Field'
  const counts = new Map<string, number>()
  for (const s of sorted) {
    const base = baseOf(s.label)
    counts.set(base, (counts.get(base) || 0) + 1)
  }
  const seen = new Map<string, number>()
  return sorted
    .map((s) => {
      const base = baseOf(s.label)
      let label = base
      if ((counts.get(base) || 0) > 1) {
        const n = (seen.get(base) || 0) + 1
        seen.set(base, n)
        label = `${base} (${n})`
      }
      const body = String(s.text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
      return `## ${label}\n\n${body}`.trimEnd()
    })
    .join('\n\n')
}

/**
 * Parse ## sections back out. Labels alone aren't unique, so callers should
 * prefer the extension's field map over re-parsing when syncing.
 */
export function parseFormPagePlain(plain: string): { label: string; text: string }[] {
  const normalized = String(plain || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (!normalized.trim()) return []
  const lines = normalized.split('\n')
  const out: { label: string; text: string }[] = []
  let label: string | null = null
  let buf: string[] = []
  const flush = () => {
    if (label == null) return
    out.push({ label, text: buf.join('\n').replace(/^\n+/, '').replace(/\n+$/, '') })
    label = null
    buf = []
  }
  for (const line of lines) {
    const m = line.match(HEADING_RE)
    if (m) {
      flush()
      label = m[1]!.trim()
      buf = []
      continue
    }
    if (label == null) {
      // Preamble before first heading — ignore for structured sync
      continue
    }
    buf.push(line)
  }
  flush()
  return out
}
