import type { ReactNode } from 'react'

/** Tool steps that are worth showing in the AI report (skip read/search noise). */
export const REPORT_VISIBLE_AGENT_TOOLS = new Set([
  'suggest_change',
  'add_comment',
  'reply_comment',
  'resolve_comment',
])

export function isReportVisibleAgentTool(name: string): boolean {
  return REPORT_VISIBLE_AGENT_TOOLS.has(name)
}

/** Drop internal paragraph ids and other report-noise from assistant prose. */
export function simplifyAssistantText(text: string): string {
  return text
    .replace(/\*\*Paragraph\s+[A-Fa-f0-9]+\*\*:?\s*/gi, '')
    .replace(/Paragraph\s+[A-Fa-f0-9]+:\s*/gi, '')
    .replace(/\[document read\]/gi, '')
    .trim()
}

function parseInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*)/g
  let last = 0
  let i = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const start = m.index
    if (start > last) out.push(text.slice(last, start))
    const token = m[0]
    if (token.startsWith('**')) {
      out.push(
        <strong key={`${keyPrefix}-b${i++}`}>{token.slice(2, -2)}</strong>,
      )
    } else {
      out.push(<em key={`${keyPrefix}-i${i++}`}>{token.slice(1, -1)}</em>)
    }
    last = start + token.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out.length > 0 ? out : [text]
}

type ListKind = 'ol' | 'ul'

function flushList(
  items: string[],
  kind: ListKind,
  key: string,
): ReactNode | null {
  if (items.length === 0) return null
  const Tag = kind
  return (
    <Tag key={key} className={`report-agent-rich__${kind}`}>
      {items.map((item, idx) => (
        <li key={`${key}-${idx}`}>{parseInlineMarkdown(item, `${key}-${idx}`)}</li>
      ))}
    </Tag>
  )
}

/** Render common assistant markdown (bold, lists) as styled HTML — no raw **. */
export function ReportAgentRichText({ text }: { text: string }) {
  const cleaned = simplifyAssistantText(text)
  if (!cleaned) return null

  const lines = cleaned.split('\n')
  const blocks: ReactNode[] = []
  let para: string[] = []
  let listItems: string[] = []
  let listKind: ListKind | null = null
  let blockIdx = 0

  const flushParagraph = () => {
    const body = para.join(' ').trim()
    para = []
    if (!body) return
    blocks.push(
      <p key={`p-${blockIdx++}`} className="report-agent-rich__p">
        {parseInlineMarkdown(body, `p-${blockIdx}`)}
      </p>,
    )
  }

  const flushListBlock = () => {
    if (!listKind) return
    const node = flushList(listItems, listKind, `l-${blockIdx++}`)
    listItems = []
    listKind = null
    if (node) blocks.push(node)
  }

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) {
      flushListBlock()
      flushParagraph()
      continue
    }

    const ol = /^(\d+)\.\s+(.+)$/.exec(line)
    const ul = /^[-*•]\s+(.+)$/.exec(line)

    if (ol) {
      flushParagraph()
      if (listKind && listKind !== 'ol') flushListBlock()
      listKind = 'ol'
      listItems.push(ol[2])
      continue
    }

    if (ul) {
      flushParagraph()
      if (listKind && listKind !== 'ul') flushListBlock()
      listKind = 'ul'
      listItems.push(ul[1])
      continue
    }

    flushListBlock()
    para.push(line)
  }

  flushListBlock()
  flushParagraph()

  if (blocks.length === 0) {
    return (
      <div className="report-agent-rich">
        {parseInlineMarkdown(cleaned, 'fallback')}
      </div>
    )
  }

  return <div className="report-agent-rich">{blocks}</div>
}
