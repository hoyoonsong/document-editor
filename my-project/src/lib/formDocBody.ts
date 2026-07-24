/**
 * Minimal EigenPal-compatible doc_body_json from plain text so form-copilot
 * saves hydrate correctly in DocxEditorApp via documentFromSyncedBodyJson.
 */

function newParaId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()
  }
  return `P${Date.now().toString(36).toUpperCase()}`
}

function paragraphFromText(text: string): Record<string, unknown> {
  return {
    type: 'paragraph',
    paraId: newParaId(),
    content: [
      {
        type: 'run',
        content: [{ type: 'text', text }],
        formatting: {
          fontSize: 22,
          fontFamily: { ascii: 'Arial', hAnsi: 'Arial' },
        },
      },
    ],
  }
}

/** Split plain text into paragraphs; empty string → one empty paragraph. */
export function plainTextToSyncedBodyJson(
  plain: string,
): Record<string, unknown> {
  const normalized = plain.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = normalized.length === 0 ? [''] : normalized.split('\n')
  const content = lines.map((line) => paragraphFromText(line))
  return {
    content,
    plainFallback: normalized,
  }
}

/** TipTap / contenteditable-ish HTML → plain text (line breaks from blocks). */
export function htmlToPlainText(html: string): string {
  if (typeof document === 'undefined') {
    return html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd()
  }
  const el = document.createElement('div')
  el.innerHTML = html
  const blocks = el.querySelectorAll('p, div, li, h1, h2, h3, h4, h5, h6')
  if (blocks.length === 0) {
    return (el.innerText || el.textContent || '').replace(/\u00a0/g, ' ')
  }
  const parts: string[] = []
  blocks.forEach((b) => {
    parts.push((b.textContent || '').replace(/\u00a0/g, ' '))
  })
  return parts.join('\n').replace(/\n{3,}/g, '\n\n')
}

/** Plain text → TipTap-friendly HTML paragraphs. */
export function plainTextToHtml(plain: string): string {
  const normalized = plain.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (!normalized) return '<p></p>'
  return normalized
    .split('\n')
    .map((line) => {
      const escaped = line
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
      return `<p>${escaped || '<br>'}</p>`
    })
    .join('')
}

/** Serializable form-editor comment thread (TipTap DocComment marks). */
export type FormCommentThread = {
  id: string
  text: string
  quote: string
  resolved?: boolean
  updatedAt?: string | null
}

function eigenCommentParagraph(text: string): Record<string, unknown> {
  return {
    type: 'paragraph',
    formatting: {},
    content: [
      {
        type: 'run',
        formatting: {},
        content: [{ type: 'text', text }],
      },
    ],
  }
}

function runText(run: Record<string, unknown>): string {
  const parts = Array.isArray(run.content) ? run.content : []
  return parts
    .filter(
      (p): p is { type: string; text?: string } =>
        Boolean(p && typeof p === 'object' && (p as { type?: string }).type === 'text'),
    )
    .map((p) => String(p.text ?? ''))
    .join('')
}

/**
 * Attach form TipTap comments onto an EigenPal body so DocxEditorApp can show
 * them (comments[] + commentRangeStart/End around the quoted text).
 */
export function attachFormCommentsToBody(
  body: Record<string, unknown>,
  threads: FormCommentThread[],
  author = 'You',
): Record<string, unknown> {
  if (!Array.isArray(threads) || threads.length === 0) return body

  const content: Record<string, unknown>[] = Array.isArray(body.content)
    ? (body.content as Record<string, unknown>[]).map((p) =>
        p && typeof p === 'object'
          ? ({
              ...p,
              content: Array.isArray(p.content) ? [...(p.content as unknown[])] : p.content,
            } as Record<string, unknown>)
          : p,
      )
    : []

  const comments: Record<string, unknown>[] = []
  let nextId = 1

  for (const thread of threads) {
    const text = String(thread?.text ?? '').trim()
    if (!text) continue
    const id = nextId++
    const quote = String(thread.quote ?? '').trim()
    comments.push({
      id,
      author,
      date:
        typeof thread.updatedAt === 'string' && thread.updatedAt
          ? thread.updatedAt
          : new Date().toISOString(),
      done: Boolean(thread.resolved),
      content: [eigenCommentParagraph(text)],
    })

    if (!quote) continue

    let placed = false
    for (let pi = 0; pi < content.length && !placed; pi++) {
      const para = content[pi]
      if (!para || para.type !== 'paragraph' || !Array.isArray(para.content)) continue
      const items = para.content as Record<string, unknown>[]
      for (let ri = 0; ri < items.length; ri++) {
        const item = items[ri]
        if (!item || item.type !== 'run') continue
        const full = runText(item)
        const idx = full.indexOf(quote)
        if (idx < 0) continue
        const before = full.slice(0, idx)
        const after = full.slice(idx + quote.length)
        const fmt =
          item.formatting && typeof item.formatting === 'object'
            ? { ...(item.formatting as object) }
            : {}
        const replacement: Record<string, unknown>[] = []
        if (before) {
          replacement.push({
            type: 'run',
            formatting: fmt,
            content: [{ type: 'text', text: before }],
          })
        }
        replacement.push({ type: 'commentRangeStart', id })
        replacement.push({
          type: 'run',
          formatting: fmt,
          content: [{ type: 'text', text: quote }],
        })
        replacement.push({ type: 'commentRangeEnd', id })
        if (after) {
          replacement.push({
            type: 'run',
            formatting: fmt,
            content: [{ type: 'text', text: after }],
          })
        }
        para.content = [...items.slice(0, ri), ...replacement, ...items.slice(ri + 1)]
        content[pi] = para
        placed = true
        break
      }
    }
  }

  return {
    ...body,
    content,
    comments,
  }
}

function eigenCommentPlainText(comment: Record<string, unknown>): string {
  const parts: string[] = []
  const blocks = Array.isArray(comment.content) ? comment.content : []
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue
    const b = block as Record<string, unknown>
    if (b.type !== 'paragraph' || !Array.isArray(b.content)) continue
    for (const run of b.content) {
      if (!run || typeof run !== 'object') continue
      const r = run as Record<string, unknown>
      if (r.type === 'run') parts.push(runText(r))
    }
  }
  return parts.join('').trim()
}

/** Rebuild page plain from EigenPal body content (ignores stale plainFallback). */
export function plainTextFromEigenBody(body: Record<string, unknown>): string {
  if (typeof body.plainFallback === 'string' && !Array.isArray(body.content)) {
    return body.plainFallback
  }
  const content = Array.isArray(body.content) ? body.content : []
  if (content.length === 0 && typeof body.plainFallback === 'string') {
    return body.plainFallback
  }
  const lines: string[] = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    const b = block as Record<string, unknown>
    if (b.type !== 'paragraph') continue
    const items = Array.isArray(b.content) ? (b.content as Record<string, unknown>[]) : []
    let line = ''
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      if (item.type === 'run') line += runText(item)
    }
    const formatting = b.formatting as { styleId?: string } | undefined
    const isHeading =
      formatting?.styleId === 'Heading2' ||
      items.some((it) => {
        const fmt = it?.formatting as { bold?: boolean; fontSize?: number } | undefined
        return Boolean(fmt?.bold && (fmt.fontSize ?? 0) >= 28)
      })
    if (isHeading && line && !line.startsWith('## ')) {
      lines.push(`## ${line}`)
    } else {
      lines.push(line)
    }
  }
  return lines.join('\n').replace(/\n+$/, '')
}

/**
 * Pull TipTap-shaped threads back out of an EigenPal body (inverse of
 * attachFormCommentsToBody) so the extension can show doc-editor comments.
 */
export function extractFormCommentsFromEigenBody(
  body: Record<string, unknown>,
): FormCommentThread[] {
  const comments = Array.isArray(body.comments) ? body.comments : []
  if (comments.length === 0) return []

  const quotes = new Map<number, string>()
  const content = Array.isArray(body.content) ? body.content : []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    const b = block as Record<string, unknown>
    if (b.type !== 'paragraph' || !Array.isArray(b.content)) continue
    let activeId: number | null = null
    let buf = ''
    for (const item of b.content as Record<string, unknown>[]) {
      if (!item || typeof item !== 'object') continue
      if (item.type === 'commentRangeStart' && typeof item.id === 'number') {
        activeId = item.id
        buf = ''
      } else if (item.type === 'commentRangeEnd' && typeof item.id === 'number') {
        if (activeId != null) quotes.set(activeId, buf)
        activeId = null
        buf = ''
      } else if (item.type === 'run' && activeId != null) {
        buf += runText(item)
      }
    }
  }

  const threads: FormCommentThread[] = []
  for (const raw of comments) {
    if (!raw || typeof raw !== 'object') continue
    const c = raw as Record<string, unknown>
    const id = typeof c.id === 'number' ? c.id : null
    if (id == null) continue
    const text = eigenCommentPlainText(c)
    if (!text) continue
    threads.push({
      id: `eigen-${id}`,
      text,
      quote: quotes.get(id) ?? '',
      resolved: Boolean(c.done),
      updatedAt: typeof c.date === 'string' ? c.date : null,
    })
  }
  return threads
}

function escapeHtmlText(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Wrap quoted spans in TipTap DocComment mark HTML. */
export function applyFormCommentsToHtml(
  html: string,
  threads: FormCommentThread[],
): string {
  let out = html
  for (const t of threads) {
    const quote = String(t.quote ?? '')
    const text = String(t.text ?? '').trim()
    if (!quote || !text) continue
    const id = String(t.id)
    if (out.includes(`data-doc-comment-id="${escapeHtmlText(id)}"`)) continue
    const escapedQuote = escapeHtmlText(quote)
    const idx = out.indexOf(escapedQuote)
    if (idx < 0) continue
    const attrs = [
      `data-doc-comment-id="${escapeHtmlText(id)}"`,
      `data-doc-comment-text="${escapeHtmlText(text)}"`,
      t.resolved ? 'data-doc-comment-resolved="true"' : '',
      t.updatedAt
        ? `data-doc-comment-updated="${escapeHtmlText(String(t.updatedAt))}"`
        : '',
      `class="docs-comment-range${t.resolved ? ' docs-comment-range--resolved' : ''}"`,
    ]
      .filter(Boolean)
      .join(' ')
    out =
      out.slice(0, idx) +
      `<span ${attrs}>${escapedQuote}</span>` +
      out.slice(idx + escapedQuote.length)
  }
  return out
}

/** Extract `## Label` section body from a form page plain document. */
export function extractFormSectionPlain(
  pagePlain: string,
  label: string,
): string | null {
  const rawWant = String(label || '').trim().toLowerCase()
  if (!rawWant) return null
  const baseWant = rawWant.replace(/\s*\(\d+\)\s*$/, '').trim()
  const lines = String(pagePlain ?? '').replace(/\r\n/g, '\n').split('\n')

  const tryMatch = (exact: boolean): string | null => {
    let capturing = false
    const out: string[] = []
    for (const line of lines) {
      const heading = line.match(/^##\s+(.+?)\s*$/)
      if (heading) {
        if (capturing) break
        const got = heading[1].trim().toLowerCase()
        const baseGot = got.replace(/\s*\(\d+\)\s*$/, '').trim()
        capturing = exact ? got === rawWant : baseGot === baseWant
        continue
      }
      if (capturing) out.push(line)
    }
    if (!capturing && out.length === 0) return null
    return out.join('\n').replace(/^\n+/, '').replace(/\n+$/, '')
  }

  // Prefer exact "## Answer (2)" before base "## Answer".
  return tryMatch(true) ?? tryMatch(false)
}
