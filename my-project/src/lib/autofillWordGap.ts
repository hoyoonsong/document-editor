import type { EditorState } from 'prosemirror-state'

const WORD_CHAR = /[\p{L}\p{N}'’]/u

/** Text of the current word fragment before the cursor (since last whitespace). */
export function getWordPrefixBefore(state: EditorState, from: number): string {
  const $pos = state.doc.resolve(from)
  const textBefore = state.doc.textBetween($pos.start(), from, '')
  const lastSpace = textBefore.lastIndexOf(' ')
  return lastSpace >= 0 ? textBefore.slice(lastSpace + 1) : textBefore
}

export function isWordChar(ch: string): boolean {
  return ch.length > 0 && WORD_CHAR.test(ch)
}

/** True when the caret sits between letters of the same word, e.g. wr|iting. */
export function caretIsInsideWord(charBefore: string, charAfter: string): boolean {
  return isWordChar(charBefore) && isWordChar(charAfter)
}

export function charsAroundCaret(
  state: EditorState,
  from: number,
): { charBefore: string; charAfter: string } {
  const $pos = state.doc.resolve(from)
  const charBefore =
    from > $pos.start() ? state.doc.textBetween(from - 1, from, '') : ''
  const charAfter =
    from < $pos.end() ? state.doc.textBetween(from, from + 1, '') : ''
  return { charBefore, charAfter }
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
