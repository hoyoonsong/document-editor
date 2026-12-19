import { describe, expect, it } from 'vitest'
import {
  formatAttachmentLabel,
  pastedTextShouldAttach,
  unwrapQuotedSnippet,
} from './attachmentLabel'

describe('formatAttachmentLabel', () => {
  it('keeps a short excerpt in quotes', () => {
    expect(formatAttachmentLabel('Fix this')).toBe('"Fix this"')
  })

  it('compresses a longer phrase to a short quoted preview', () => {
    expect(formatAttachmentLabel('Writing with AI, not by AI.')).toBe(
      '"Writing wi…by AI."',
    )
  })

  it('notes multi-line excerpts', () => {
    expect(formatAttachmentLabel('Hello there\nSecond line')).toBe(
      '"Hello ther…d line" · 2 lines',
    )
  })
})

describe('unwrapQuotedSnippet', () => {
  it('strips wrapping quotes', () => {
    expect(unwrapQuotedSnippet('"Writing with AI, not by AI."')).toBe(
      'Writing with AI, not by AI.',
    )
    expect(unwrapQuotedSnippet('“Hello”')).toBe('Hello')
  })

  it('leaves unquoted text alone', () => {
    expect(unwrapQuotedSnippet('Writing with AI')).toBe('Writing with AI')
  })
})

describe('pastedTextShouldAttach', () => {
  it('attaches quoted snippets even when short', () => {
    expect(pastedTextShouldAttach('"AI"')).toBe(true)
    expect(pastedTextShouldAttach("'tone'")).toBe(true)
  })

  it('attaches longer or multi-line pastes', () => {
    expect(pastedTextShouldAttach('Writing with AI, not by AI.')).toBe(true)
    expect(pastedTextShouldAttach('one\ntwo')).toBe(true)
    expect(pastedTextShouldAttach('please rewrite this sentence')).toBe(true)
  })

  it('leaves short unquoted pastes as regular text', () => {
    expect(pastedTextShouldAttach('summarize')).toBe(false)
    expect(pastedTextShouldAttach('fix grammar')).toBe(false)
  })
})
