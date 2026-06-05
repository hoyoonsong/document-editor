export const UNTITLED_DOCUMENT = 'Untitled document'

const UNTITLED_LOWER = UNTITLED_DOCUMENT.toLowerCase()

/** Title is empty or still the default placeholder (not user-named). */
export function isUntitledDocument(title: string | null | undefined): boolean {
  const t = (title ?? '').trim().replace(/\.docx$/i, '')
  if (!t) return true
  return t.toLowerCase() === UNTITLED_LOWER
}

/** Google Docs–style: first few words of the document body. */
export function titleFromFirstWords(text: string, maxWords = 6): string | null {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (!normalized) return null
  const words = normalized.split(' ').filter(Boolean).slice(0, maxWords)
  if (words.length === 0) return null
  const raw = words.join(' ')
  if (raw.length > 80) return `${raw.slice(0, 77).trim()}…`
  return raw
}

export function normalizeStoredTitle(title: string): string {
  const trimmed = title.trim()
  if (!trimmed) return UNTITLED_DOCUMENT
  return trimmed.endsWith('.docx') ? trimmed : `${trimmed}.docx`
}
