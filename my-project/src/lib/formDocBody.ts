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

/** Same line height as the form editor. No extra space before or after. */
const PLAIN_PARAGRAPH_SPACING = {
  spaceBefore: 0,
  spaceAfter: 0,
  lineSpacing: 360,
  lineSpacingRule: 'auto',
  spacingExplicit: { before: true, after: true },
}

function paragraphFromText(text: string): Record<string, unknown> {
  return {
    type: 'paragraph',
    paraId: newParaId(),
    formatting: PLAIN_PARAGRAPH_SPACING,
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

/** One block is one line. Blank lines in the text stay blank lines. */
export function blocksToPlainText(blocks: string[]): string {
  return blocks.join('\n')
}

/**
 * True when `next` is `prev` with extra line breaks inserted and no other
 * change. Opening the editor must not adopt that copy.
 */
export function addsOnlyLineBreaks(prev: string, next: string): boolean {
  const norm = (s: string) => s.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const a = norm(prev)
  const b = norm(next)
  if (!a.trim() || a === b) return false
  const compact = (s: string) => s.replace(/\n+/g, '\n')
  return compact(a) === compact(b) && b.length > a.length
}

function blockInnerText(innerHtml: string): string {
  const text = innerHtml
    .replace(/<br\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\u00a0/g, ' ')
  if (!text.replace(/\n/g, '').trim()) return ''
  return text
}

/** TipTap / contenteditable-ish HTML → plain text (line breaks from blocks). */
export function htmlToPlainText(html: string): string {
  const blockRe = /<(p|div|li|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/gi
  const blocks: string[] = []
  let found = false
  let match: RegExpExecArray | null
  while ((match = blockRe.exec(html))) {
    found = true
    blocks.push(blockInnerText(match[2] ?? ''))
  }
  if (!found) {
    return html
      .replace(/<br\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\u00a0/g, ' ')
      .trimEnd()
  }
  return blocksToPlainText(blocks)
}

function escapeHtmlText(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function paragraphHtml(text: string): string {
  // Empty paragraphs must be `<p></p>`. `<p><br></p>` parses as a hard break,
  // and ProseMirror then adds its own trailing break, so one blank line
  // renders as two when the editor opens again.
  if (!text) return '<p></p>'
  const inner = text.split('\n').map(escapeHtmlText).join('<br>')
  return `<p>${inner}</p>`
}

/**
 * Drop hard breaks that are the only content of a paragraph. Those are blank
 * lines; a `<br>` inside them becomes an extra line on the next open.
 */
export function normalizeFormEditorHtml(html: string): string {
  return html.replace(
    /<p\b([^>]*)>(?:\s*<br\b[^>]*\/?\s*>)+\s*<\/p>/gi,
    '<p$1></p>',
  )
}

/** Plain text → TipTap paragraphs. One newline is one line; nothing is added. */
export function plainTextToHtml(plain: string): string {
  const normalized = plain.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (!normalized) return '<p></p>'
  return normalizeFormEditorHtml(
    normalized.split('\n').map(paragraphHtml).join('') || '<p></p>',
  )
}

/** One message in a form-editor comment thread. */
export type FormCommentReply = {
  id: string
  text: string
  author?: string
  createdAt?: string | null
}

/** Serializable form-editor comment thread (TipTap DocComment marks). */
export type FormCommentThread = {
  id: string
  text: string
  quote: string
  resolved?: boolean
  updatedAt?: string | null
  author?: string
  replies?: FormCommentReply[]
}

/** Keep reply objects that have text. Accepts an array or a JSON attribute string. */
export function sanitizeFormReplies(raw: unknown): FormCommentReply[] {
  let list: unknown[] = []
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return []
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (Array.isArray(parsed)) list = parsed
    } catch {
      return []
    }
  } else if (Array.isArray(raw)) {
    list = raw
  } else {
    return []
  }
  const out: FormCommentReply[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const text = typeof rec.text === 'string' ? rec.text.trim() : ''
    if (!text) continue
    const author = typeof rec.author === 'string' ? rec.author.trim() : ''
    out.push({
      id: typeof rec.id === 'string' && rec.id ? rec.id : `r-${out.length + 1}`,
      text,
      ...(author ? { author } : {}),
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : null,
    })
  }
  return out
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

type TextSegment = {
  start: number
  end: number
  kind: 'run' | 'link'
  formatting?: Record<string, unknown>
  link?: Record<string, unknown>
  text: string
}

function hyperlinkPlain(link: Record<string, unknown>): string {
  const children = Array.isArray(link.children) ? link.children : []
  return children
    .map((child) => {
      if (!child || typeof child !== 'object') return ''
      const node = child as Record<string, unknown>
      if (node.type === 'run') return runText(node)
      return ''
    })
    .join('')
}

function paragraphSegments(para: Record<string, unknown>): {
  text: string
  segments: TextSegment[]
} {
  const items = Array.isArray(para.content) ? (para.content as Record<string, unknown>[]) : []
  const segments: TextSegment[] = []
  let pos = 0
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    if (item.type === 'commentRangeStart' || item.type === 'commentRangeEnd') continue
    if (item.type === 'run') {
      const text = runText(item)
      if (!text) continue
      const formatting =
        item.formatting && typeof item.formatting === 'object'
          ? { ...(item.formatting as Record<string, unknown>) }
          : {}
      segments.push({ start: pos, end: pos + text.length, kind: 'run', formatting, text })
      pos += text.length
    } else if (item.type === 'hyperlink') {
      const text = hyperlinkPlain(item)
      if (!text) continue
      segments.push({ start: pos, end: pos + text.length, kind: 'link', link: item, text })
      pos += text.length
    }
  }
  return { text: segments.map((s) => s.text).join(''), segments }
}

type QuoteSlot = { para: number; start: number; end: number }

function quoteSlots(paragraphs: string[], quote: string): QuoteSlot[] {
  const slots: QuoteSlot[] = []
  if (!quote) return slots
  for (let para = 0; para < paragraphs.length; para++) {
    const text = paragraphs[para] ?? ''
    let from = 0
    while (from < text.length) {
      const index = text.indexOf(quote, from)
      if (index < 0) break
      slots.push({ para, start: index, end: index + quote.length })
      from = index + quote.length
    }
  }
  return slots
}

/**
 * Place each thread on its quote. One occurrence stacks every thread that
 * quotes it. Several occurrences are handed out in order, and extras stack
 * on the last one.
 */
function rangesByParagraph<T extends { quote: string }>(
  paragraphs: string[],
  threads: T[],
): Map<number, { start: number; end: number; thread: T }[]> {
  const groups = new Map<string, T[]>()
  for (const thread of threads) {
    const quote = String(thread.quote ?? '')
    if (!quote) continue
    const list = groups.get(quote) ?? []
    list.push(thread)
    groups.set(quote, list)
  }
  const byPara = new Map<number, { start: number; end: number; thread: T }[]>()
  for (const [quote, group] of groups) {
    const slots = quoteSlots(paragraphs, quote)
    if (slots.length === 0) continue
    group.forEach((thread, i) => {
      const slot = slots[Math.min(i, slots.length - 1)]!
      const list = byPara.get(slot.para) ?? []
      list.push({ start: slot.start, end: slot.end, thread })
      byPara.set(slot.para, list)
    })
  }
  return byPara
}

function rebuildParagraphContent(
  text: string,
  segments: TextSegment[],
  ranges: { id: number; start: number; end: number }[],
): Record<string, unknown>[] {
  const live = ranges.filter((r) => r.end > r.start && r.start >= 0 && r.end <= text.length)
  const points = new Set<number>([0, text.length])
  for (const r of live) {
    points.add(r.start)
    points.add(r.end)
  }
  for (const seg of segments) {
    points.add(seg.start)
    points.add(seg.end)
  }
  const bounds = [...points].filter((n) => n >= 0 && n <= text.length).sort((a, b) => a - b)
  const items: Record<string, unknown>[] = []
  for (let i = 0; i < bounds.length; i++) {
    const at = bounds[i]!
    const ending = live
      .filter((r) => r.end === at)
      .sort((a, b) => b.start - a.start || b.id - a.id)
    for (const r of ending) items.push({ type: 'commentRangeEnd', id: r.id })
    const starting = live
      .filter((r) => r.start === at)
      .sort((a, b) => a.start - b.start || b.end - a.end || a.id - b.id)
    for (const r of starting) items.push({ type: 'commentRangeStart', id: r.id })
    const next = bounds[i + 1]
    if (next == null || next <= at) continue
    const seg = segments.find((s) => s.start <= at && next <= s.end)
    if (seg?.kind === 'link' && seg.link && seg.start === at && seg.end === next) {
      items.push(seg.link)
      continue
    }
    const formatting = seg?.formatting ? { ...seg.formatting } : {}
    items.push({
      type: 'run',
      formatting,
      content: [{ type: 'text', text: text.slice(at, next) }],
    })
  }
  return items
}

/**
 * Attach form TipTap comments onto an EigenPal body so DocxEditorApp can show
 * them (comments[] + commentRangeStart/End around the quoted text).
 * Replies are child comments (`parentId`) and share the root highlight.
 * Several threads may quote the same span; each gets its own range.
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
  const placeable: { id: number; quote: string }[] = []
  let nextId = 1

  for (const thread of threads) {
    const text = String(thread?.text ?? '').trim()
    if (!text) continue
    const id = nextId++
    const quote = String(thread.quote ?? '')
    const threadAuthor = storedCommentAuthor(thread.author, author)
    comments.push({
      id,
      author: threadAuthor,
      date:
        typeof thread.updatedAt === 'string' && thread.updatedAt
          ? thread.updatedAt
          : new Date().toISOString(),
      done: Boolean(thread.resolved),
      content: [eigenCommentParagraph(text)],
    })
    if (quote) placeable.push({ id, quote })
    for (const reply of sanitizeFormReplies(thread.replies)) {
      const replyId = nextId++
      comments.push({
        id: replyId,
        parentId: id,
        author: storedCommentAuthor(reply.author, threadAuthor),
        date: reply.createdAt || new Date().toISOString(),
        content: [eigenCommentParagraph(reply.text)],
      })
    }
  }

  const plains: string[] = []
  const segs: TextSegment[][] = []
  const paraIndexes: number[] = []
  for (let pi = 0; pi < content.length; pi++) {
    const para = content[pi]
    if (!para || para.type !== 'paragraph') continue
    const parsed = paragraphSegments(para)
    plains.push(parsed.text)
    segs.push(parsed.segments)
    paraIndexes.push(pi)
  }

  const byPara = rangesByParagraph(plains, placeable)
  for (const [localIdx, ranges] of byPara) {
    const pi = paraIndexes[localIdx]
    if (pi == null) continue
    const para = content[pi]
    if (!para) continue
    para.content = rebuildParagraphContent(
      plains[localIdx] ?? '',
      segs[localIdx] ?? [],
      ranges.map((r) => ({ id: r.thread.id, start: r.start, end: r.end })),
    )
    content[pi] = para
  }

  return {
    ...body,
    content,
    comments,
  }
}

/** Restore run formatting that sync v3 packed into `body._styles`. Does not mutate `body`. */
function withExpandedRunStyles(body: Record<string, unknown>): Record<string, unknown> {
  if (body._syncV !== 3 || !body._styles || typeof body._styles !== 'object') return body
  const styles = body._styles as Record<string, Record<string, unknown>>
  let cloned: Record<string, unknown>
  try {
    cloned = structuredClone(body)
  } catch {
    return body
  }
  delete cloned._styles
  delete cloned._syncV
  const walk = (nodes: unknown) => {
    if (!Array.isArray(nodes)) return
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue
      const n = node as Record<string, unknown>
      if (n.type === 'run' && typeof n.styleId === 'string' && styles[n.styleId]) {
        const prev =
          n.formatting && typeof n.formatting === 'object'
            ? (n.formatting as Record<string, unknown>)
            : {}
        n.formatting = { ...styles[n.styleId], ...prev }
        delete n.styleId
      }
      if (Array.isArray(n.content)) walk(n.content)
      if (Array.isArray(n.children)) walk(n.children)
    }
  }
  walk(cloned.content)
  return cloned
}

function paragraphIsFormHeading(block: Record<string, unknown>, items: Record<string, unknown>[]): boolean {
  const formatting = block.formatting as { styleId?: string } | undefined
  const styleId = formatting?.styleId
  if (typeof styleId === 'string' && /^Heading\d/i.test(styleId)) return true
  return items.some((it) => {
    const fmt = it?.formatting as { bold?: boolean; fontSize?: number } | undefined
    return Boolean(fmt?.bold && (fmt.fontSize ?? 0) >= 28)
  })
}

/** "You" is a placeholder, not an account. Prefer the signed-in name. */
function storedCommentAuthor(raw: string | undefined, fallback: string): string {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (name && name !== 'You') return name
  const account = fallback.trim()
  if (account) return account
  return name || 'You'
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
  const source = withExpandedRunStyles(body)
  if (typeof source.plainFallback === 'string' && !Array.isArray(source.content)) {
    return source.plainFallback
  }
  const content = Array.isArray(source.content) ? source.content : []
  if (content.length === 0 && typeof source.plainFallback === 'string') {
    return source.plainFallback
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
      else if (item.type === 'hyperlink' && Array.isArray(item.children)) {
        for (const child of item.children) {
          if (child && typeof child === 'object' && (child as { type?: string }).type === 'run') {
            line += runText(child as Record<string, unknown>)
          }
        }
      }
    }
    const isHeading = paragraphIsFormHeading(b, items)
    if (isHeading && line && !line.startsWith('## ')) {
      lines.push(`## ${line}`)
    } else {
      lines.push(line)
    }
  }
  return lines.join('\n').replace(/\n+$/, '')
}

function collectCommentQuotes(body: Record<string, unknown>): Map<number, string> {
  const quotes = new Map<number, string>()
  const content = Array.isArray(body.content) ? body.content : []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    const b = block as Record<string, unknown>
    if (b.type !== 'paragraph' || !Array.isArray(b.content)) continue
    const open: number[] = []
    const buf = new Map<number, string>()
    for (const item of b.content as Record<string, unknown>[]) {
      if (!item || typeof item !== 'object') continue
      if (item.type === 'commentRangeStart' && typeof item.id === 'number') {
        if (!buf.has(item.id)) buf.set(item.id, '')
        open.push(item.id)
      } else if (item.type === 'commentRangeEnd' && typeof item.id === 'number') {
        if (buf.has(item.id)) quotes.set(item.id, buf.get(item.id) ?? '')
        const idx = open.lastIndexOf(item.id)
        if (idx >= 0) open.splice(idx, 1)
      } else if (open.length > 0) {
        const text =
          item.type === 'run'
            ? runText(item)
            : item.type === 'hyperlink'
              ? hyperlinkPlain(item)
              : ''
        if (!text) continue
        for (const id of open) buf.set(id, (buf.get(id) ?? '') + text)
      }
    }
  }
  return quotes
}

/**
 * Pull TipTap-shaped threads back out of an EigenPal body (inverse of
 * attachFormCommentsToBody) so the extension can show doc-editor comments.
 * Replies (`parentId`) stay on their parent thread instead of becoming a
 * second highlight. Overlapping range markers keep each parent's quote.
 */
export function extractFormCommentsFromEigenBody(
  body: Record<string, unknown>,
): FormCommentThread[] {
  const comments = Array.isArray(body.comments) ? body.comments : []
  if (comments.length === 0) return []

  const quotes = collectCommentQuotes(body)
  type Node = {
    eigenId: number
    parentEigenId: number | null
    text: string
    author: string
    date: string | null
    done: boolean
  }
  const nodes: Node[] = []
  for (const raw of comments) {
    if (!raw || typeof raw !== 'object') continue
    const c = raw as Record<string, unknown>
    const eigenId = typeof c.id === 'number' ? c.id : null
    if (eigenId == null) continue
    const text = eigenCommentPlainText(c)
    if (!text) continue
    nodes.push({
      eigenId,
      parentEigenId: typeof c.parentId === 'number' ? c.parentId : null,
      text,
      author: typeof c.author === 'string' ? c.author.trim() : '',
      date: typeof c.date === 'string' ? c.date : null,
      done: Boolean(c.done),
    })
  }

  const ids = new Set(nodes.map((n) => n.eigenId))
  const tops = nodes.filter((n) => n.parentEigenId == null || !ids.has(n.parentEigenId))
  const replyNodes = nodes.filter(
    (n) => n.parentEigenId != null && ids.has(n.parentEigenId),
  )

  return tops.map((t) => {
    const replies = replyNodes
      .filter((r) => r.parentEigenId === t.eigenId)
      .map((r) => ({
        id: `eigen-${r.eigenId}`,
        text: r.text,
        ...(r.author ? { author: r.author } : {}),
        createdAt: r.date,
      }))
    return {
      id: `eigen-${t.eigenId}`,
      text: t.text,
      quote: quotes.get(t.eigenId) ?? '',
      resolved: t.done,
      updatedAt: t.date,
      ...(t.author ? { author: t.author } : {}),
      ...(replies.length ? { replies } : {}),
    }
  })
}

type HtmlPiece = { kind: 'tag'; html: string } | { kind: 'text'; text: string }

function decodeHtmlText(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function tokenizeHtml(html: string): HtmlPiece[] {
  const out: HtmlPiece[] = []
  const re = /<[^>]+>/g
  let last = 0
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m.index > last) out.push({ kind: 'text', text: decodeHtmlText(html.slice(last, m.index)) })
    out.push({ kind: 'tag', html: m[0] })
    last = m.index + m[0].length
  }
  if (last < html.length) out.push({ kind: 'text', text: decodeHtmlText(html.slice(last)) })
  return out
}

function textOfHtml(html: string): string {
  return tokenizeHtml(html)
    .filter((p): p is { kind: 'text'; text: string } => p.kind === 'text')
    .map((p) => p.text)
    .join('')
}

/** Drop comment spans and keep their text, so applying threads is idempotent. */
function stripFormCommentMarks(html: string): string {
  const pieces = tokenizeHtml(html)
  const out: string[] = []
  const stack: Array<'comment' | 'other'> = []
  for (const piece of pieces) {
    if (piece.kind === 'tag' && /^<span\b/i.test(piece.html)) {
      if (/data-doc-comment-id\s*=/i.test(piece.html)) {
        stack.push('comment')
        continue
      }
      stack.push('other')
      out.push(piece.html)
      continue
    }
    if (piece.kind === 'tag' && /^<\/span>/i.test(piece.html)) {
      const kind = stack.pop()
      if (kind === 'comment') continue
      out.push(piece.html)
      continue
    }
    out.push(piece.kind === 'tag' ? piece.html : escapeHtmlText(piece.text))
  }
  return out.join('')
}

function commentSpanOpen(thread: FormCommentThread): string {
  const replies = sanitizeFormReplies(thread.replies)
  const attrs = [
    `data-doc-comment-id="${escapeHtmlText(String(thread.id))}"`,
    `data-doc-comment-text="${escapeHtmlText(String(thread.text ?? ''))}"`,
  ]
  if (thread.author) attrs.push(`data-doc-comment-author="${escapeHtmlText(thread.author)}"`)
  if (thread.resolved) attrs.push('data-doc-comment-resolved="true"')
  if (thread.updatedAt) {
    attrs.push(`data-doc-comment-updated="${escapeHtmlText(String(thread.updatedAt))}"`)
  }
  if (replies.length) {
    attrs.push(`data-doc-comment-replies="${escapeHtmlText(JSON.stringify(replies))}"`)
  }
  attrs.push(
    `class="docs-comment-range${thread.resolved ? ' docs-comment-range--resolved' : ''}"`,
  )
  return `<span ${attrs.join(' ')}>`
}

function wrapInnerWithRanges(
  innerHtml: string,
  ranges: { start: number; end: number; thread: FormCommentThread }[],
): string {
  const pieces = tokenizeHtml(innerHtml)
  const out: string[] = []
  let plainPos = 0
  let openKey = ''
  const closeAll = () => {
    if (!openKey) return
    const count = openKey.split('\0').length
    for (let i = 0; i < count; i++) out.push('</span>')
    openKey = ''
  }
  const covering = (index: number) =>
    ranges
      .filter((r) => r.start <= index && index < r.end)
      .sort(
        (a, b) =>
          a.start - b.start ||
          b.end - a.end ||
          String(a.thread.id).localeCompare(String(b.thread.id)),
      )
  for (const piece of pieces) {
    if (piece.kind === 'tag') {
      out.push(piece.html)
      continue
    }
    for (let i = 0; i < piece.text.length; i++) {
      const threads = covering(plainPos)
      const key = threads.map((r) => r.thread.id).join('\0')
      if (key !== openKey) {
        closeAll()
        for (const r of threads) out.push(commentSpanOpen(r.thread))
        openKey = key
      }
      out.push(escapeHtmlText(piece.text[i] ?? ''))
      plainPos++
    }
  }
  closeAll()
  return out.join('')
}

/** Wrap quoted spans in TipTap DocComment mark HTML. Overlapping quotes nest. */
export function applyFormCommentsToHtml(
  html: string,
  threads: FormCommentThread[],
): string {
  const source = stripFormCommentMarks(String(html || ''))
  const usable = (Array.isArray(threads) ? threads : []).filter(
    (t) => String(t?.text ?? '').trim() && String(t?.quote ?? ''),
  )
  if (usable.length === 0) return source

  const paras: { open: string; inner: string; close: string }[] = []
  const re = /(<p\b[^>]*>)([\s\S]*?)(<\/p>)/gi
  for (let m = re.exec(source); m; m = re.exec(source)) {
    paras.push({ open: m[1] ?? '', inner: m[2] ?? '', close: m[3] ?? '' })
  }

  if (paras.length === 0) {
    const ranges = rangesByParagraph([textOfHtml(source)], usable).get(0) ?? []
    return wrapInnerWithRanges(source, ranges)
  }

  const byPara = rangesByParagraph(
    paras.map((p) => textOfHtml(p.inner)),
    usable,
  )
  let out = ''
  let last = 0
  let i = 0
  re.lastIndex = 0
  for (let m = re.exec(source); m; m = re.exec(source)) {
    out += source.slice(last, m.index)
    out +=
      (m[1] ?? '') +
      wrapInnerWithRanges(m[2] ?? '', byPara.get(i) ?? []) +
      (m[3] ?? '')
    last = m.index + m[0].length
    i++
  }
  out += source.slice(last)
  return out
}

/**
 * Comments whose quote sits in one of the field's texts (section plain, the
 * saved draft, or the live form box). Unquoted threads are not copied onto
 * every field.
 */
export function selectFormCommentsForField(
  threads: FormCommentThread[],
  fieldTexts: Array<string | null | undefined>,
): FormCommentThread[] {
  const haystacks = fieldTexts.filter(
    (s): s is string => typeof s === 'string' && s.trim().length > 0,
  )
  return threads.filter((t) => {
    const quote = String(t?.quote || '').trim()
    const text = String(t?.text || '').trim()
    if (!text || !quote) return false
    return haystacks.some((h) => h.includes(quote))
  })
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
