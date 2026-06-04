import type { EditorState } from 'prosemirror-state'

/** Text of the current word fragment before the cursor (since last whitespace). */
export function getWordPrefixBefore(state: EditorState, from: number): string {
  const $pos = state.doc.resolve(from)
  const textBefore = state.doc.textBetween($pos.start(), from, '')
  const lastSpace = textBefore.lastIndexOf(' ')
  return lastSpace >= 0 ? textBefore.slice(lastSpace + 1) : textBefore
}

/**
 * Whether to show / insert a word boundary gap before ghost text.
 * Skips the gap when completing a partial word (e.g. "wh" + "at").
 */
export function needsLeadingWordGap(
  charBefore: string,
  wordPrefix: string,
  suffix: string,
): boolean {
  if (!charBefore || /\s/.test(charBefore)) return false
  if (suffix.length > 0 && !/\s/.test(suffix[0]) && wordPrefix.length <= 2) {
    return false
  }
  return true
}

export function autofillInsertText(
  suggestion: string,
  charBefore: string,
  wordPrefix: string,
  suffixAfter: string,
): string {
  return needsLeadingWordGap(charBefore, wordPrefix, suffixAfter)
    ? ` ${suggestion}`
    : suggestion
}
