import { describe, expect, it } from 'vitest'
import { caretIsInsideWord, isWordChar } from './autofillWordGap'

describe('caretIsInsideWord', () => {
  it('treats a caret between letters of the same word as inside', () => {
    expect(caretIsInsideWord('r', 'i')).toBe(true)
    expect(caretIsInsideWord('w', 'r')).toBe(true)
  })

  it('allows ghost text at the end of a word or after a space', () => {
    expect(caretIsInsideWord('g', '')).toBe(false)
    expect(caretIsInsideWord('g', ' ')).toBe(false)
    expect(caretIsInsideWord(' ', 'w')).toBe(false)
    expect(caretIsInsideWord('.', ' ')).toBe(false)
  })

  it('counts letters, digits, and apostrophes as word characters', () => {
    expect(isWordChar('a')).toBe(true)
    expect(isWordChar('7')).toBe(true)
    expect(isWordChar("'")).toBe(true)
    expect(isWordChar(' ')).toBe(false)
    expect(isWordChar('-')).toBe(false)
  })
})
