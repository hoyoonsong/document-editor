import { describe, expect, it } from 'vitest'
import {
  extractPasteSourceFromClipboard,
  extractPasteSourceFromClipboardHtml,
  friendlySiteLabel,
  isAiAssistSourceUrl,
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
  it('uses the host, dropping www and the path', () => {
    expect(friendlySiteLabel('https://www.nytimes.com/article')).toBe('nytimes.com')
    expect(friendlySiteLabel('https://chatgpt.com/c/abc')).toBe('chatgpt.com')
    expect(friendlySiteLabel('https://chat.openai.com/c/abc')).toBe('chat.openai.com')
    expect(
      friendlySiteLabel('https://docs.google.com/forms/d/e/abc/viewform'),
    ).toBe('docs.google.com')
    expect(
      friendlySiteLabel(
        'https://outlook.cloud.microsoft/mail/inbox/id/AAQkAGRk',
      ),
    ).toBe('outlook.cloud.microsoft')
  })
})

describe('isAiAssistSourceUrl', () => {
  it('flags common AI chat hosts', () => {
    expect(isAiAssistSourceUrl('https://chatgpt.com/c/abc')).toBe(true)
    expect(isAiAssistSourceUrl('https://chat.openai.com/c/abc')).toBe(true)
    expect(isAiAssistSourceUrl('https://claude.ai/chat/xyz')).toBe(true)
    expect(isAiAssistSourceUrl('https://gemini.google.com/app')).toBe(true)
    expect(isAiAssistSourceUrl('https://www.perplexity.ai/search')).toBe(true)
  })

  it('does not flag ordinary sites or Google Docs', () => {
    expect(isAiAssistSourceUrl('https://docs.google.com/document/d/abc')).toBe(
      false,
    )
    expect(isAiAssistSourceUrl('https://www.nytimes.com/article')).toBe(false)
    expect(isAiAssistSourceUrl(null)).toBe(false)
  })
})
