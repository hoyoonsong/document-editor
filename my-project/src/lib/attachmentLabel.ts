/** Cursor-style chip label for a document excerpt attached to the agent. */
export function formatAttachmentLabel(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return 'Selection'

  const lineCount = trimmed.split('\n').length
  const words = trimmed.split(/\s+/).filter(Boolean)
  const preview = words.slice(0, 4).join(' ')
  const ellipsis = words.length > 4 ? '…' : ''

  if (lineCount > 1) {
    return `"${preview}${ellipsis}" · ${lineCount} lines`
  }
  return `"${preview}${ellipsis}"`
}

const ATTACH_BLOCK_RE =
  /^\[Attached: ([^\]]+)\]\n"""\n([\s\S]*?)"""\n\n?/gm

export type ParsedAttachment = { label: string; text: string }

export function parseAttachmentsFromStoredContent(content: string): {
  attachments: ParsedAttachment[]
  message: string
} {
  const attachments: ParsedAttachment[] = []
  let rest = content
  let match: RegExpExecArray | null

  ATTACH_BLOCK_RE.lastIndex = 0
  while ((match = ATTACH_BLOCK_RE.exec(content)) !== null) {
    attachments.push({ label: match[1]!, text: match[2]! })
  }

  if (attachments.length > 0) {
    rest = content.replace(ATTACH_BLOCK_RE, '').trimStart()
  }

  return { attachments, message: rest }
}

export function formatMessageWithAttachments(
  text: string,
  attachments: { label: string; text: string }[],
): string {
  let out = ''
  for (const a of attachments) {
    out += `[Attached: ${a.label}]\n"""\n${a.text}\n"""\n\n`
  }
  return out + text
}
