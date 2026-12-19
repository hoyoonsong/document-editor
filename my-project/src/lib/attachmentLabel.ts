/** Cursor-style chip label for a document excerpt attached to the agent. */
export function formatAttachmentLabel(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return 'Selection'

  const lineCount = trimmed.split('\n').length
  const preview = compactQuotedPreview(trimmed)
  if (lineCount > 1) {
    return `${preview} · ${lineCount} lines`
  }
  return preview
}

function compactQuotedPreview(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= 22) return `"${flat}"`

  const start = flat.slice(0, 10).trimEnd()
  const end = flat.slice(-6).trimStart()
  return `"${start}…${end}"`
}

const QUOTE_PAIRS: Array<[string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ['“', '”'],
  ['‘', '’'],
]

/** Strip wrapping quotes so `"Writing…AI"` stores the inner excerpt. */
export function unwrapQuotedSnippet(text: string): string {
  const trimmed = text.trim()
  for (const [open, close] of QUOTE_PAIRS) {
    if (
      trimmed.startsWith(open) &&
      trimmed.endsWith(close) &&
      trimmed.length >= open.length + close.length + 1
    ) {
      return trimmed.slice(open.length, trimmed.length - close.length).trim()
    }
  }
  return trimmed
}

function isQuotedSnippet(text: string): boolean {
  const trimmed = text.trim()
  return unwrapQuotedSnippet(trimmed) !== trimmed
}

/**
 * Pastes that should become a chip instead of landing in the composer as
 * regular text: quoted snippets, multi-line excerpts, or longer phrases.
 */
export function pastedTextShouldAttach(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (isQuotedSnippet(trimmed)) return true
  if (trimmed.includes('\n')) return true
  if (trimmed.length >= 24) return true
  return trimmed.split(/\s+/).filter(Boolean).length >= 5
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
