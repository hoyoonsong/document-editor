export function countWords(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/).filter(Boolean).length
}

export function countChars(text: string, excludeSpaces: boolean): number {
  if (excludeSpaces) {
    return text.replace(/\s/g, '').length
  }
  return text.length
}
