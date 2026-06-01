import { describe, expect, it } from 'vitest'
import {
  extractPasteSourceFromClipboard,
  extractPasteSourceFromClipboardHtml,
  friendlySiteLabel,
} from './pasteSource'

describe('extractPasteSourceFromClipboardHtml', () => {
  it('reads SourceURL from Word-style HTML', () => {
    const html =
      '<html><head><!--SourceURL:https://www.stanford.edu/about--></head><body>Hi</body></html>'
    expect(extractPasteSourceFromClipboardHtml(html)).toBe(
      'https://www.stanford.edu/about',
    )
  })

  it('reads first content link href', () => {
    const html =
      '<a href="https://chatgpt.com/share/abc">Answer</a><p>Hello</p>'
    expect(extractPasteSourceFromClipboardHtml(html)).toBe(
      'https://chatgpt.com/share/abc',
    )
  })

  it('finds URLs in html comments (saved from url)', () => {
    const html =
      '<!-- saved from url=(0032)https://events.stanford.edu/events/123 -->'
    expect(extractPasteSourceFromClipboardHtml(html)).toBe(
      'https://events.stanford.edu/events/123',
    )
  })

  it('reads text/uri-list before html', () => {
    expect(
      extractPasteSourceFromClipboard({
        html: '',
        plain: 'hello',
        uriList: 'https://www.stanford.edu/about\n',
      }),
    ).toBe('https://www.stanford.edu/about')
  })
})

describe('friendlySiteLabel', () => {
  it('maps known domains', () => {
    expect(friendlySiteLabel('https://www.nytimes.com/article')).toBe(
      'New York Times',
    )
    expect(friendlySiteLabel('https://chat.openai.com/c/abc')).toBe('ChatGPT')
  })

  it('title-cases unknown domains', () => {
    expect(friendlySiteLabel('https://www.example.org/page')).toBe('Example')
  })
})
