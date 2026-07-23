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
