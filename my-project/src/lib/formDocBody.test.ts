import { describe, expect, it } from 'vitest'
import {
  attachFormCommentsToBody,
  applyFormCommentsToHtml,
  extractFormCommentsFromEigenBody,
  extractFormSectionPlain,
  plainTextFromEigenBody,
  selectFormCommentsForField,
  plainTextToHtml,
  plainTextToSyncedBodyJson,
  addsOnlyLineBreaks,
  htmlToPlainText,
  normalizeFormEditorHtml,
} from './formDocBody'

describe('formDocBody', () => {
  it('builds EigenPal-compatible paragraphs from plain text', () => {
    const body = plainTextToSyncedBodyJson('Hello\nWorld')
    expect(body.plainFallback).toBe('Hello\nWorld')
    const content = body.content as unknown[]
    expect(content).toHaveLength(2)
    const p0 = content[0] as {
      type: string
      content: { type: string; content: { type: string; text: string }[] }[]
    }
    expect(p0.type).toBe('paragraph')
    expect(p0.content[0].type).toBe('run')
    expect(p0.content[0].content[0].text).toBe('Hello')
  })

  it('keeps one newline as one line', () => {
    const html = plainTextToHtml('A\nB')
    expect(html).toBe('<p>A</p><p>B</p>')
    expect(htmlToPlainText(html)).toBe('A\nB')
  })

  it('does not add lines when a blank line is stored', () => {
    const html = plainTextToHtml('A\n\nB')
    expect(html).toBe('<p>A</p><p></p><p>B</p>')
    expect(htmlToPlainText(html)).toBe('A\n\nB')
  })

  it('strips a hard break that is the only thing in a blank line', () => {
    const html = normalizeFormEditorHtml('<p>A</p><p><br></p><p>B</p>')
    expect(html).toBe('<p>A</p><p></p><p>B</p>')
    expect(htmlToPlainText(html)).toBe('A\n\nB')
    expect(
      normalizeFormEditorHtml('<p data-para-id="X"><br class="ProseMirror-trailingBreak"></p>'),
    ).toBe('<p data-para-id="X"></p>')
  })

  it('detects a copy that only inserted line breaks', () => {
    expect(addsOnlyLineBreaks('A\nB', 'A\n\nB')).toBe(true)
    expect(addsOnlyLineBreaks('A\nB', 'A\nB')).toBe(false)
    expect(addsOnlyLineBreaks('A\nB', 'A\nC')).toBe(false)
  })

  it('stores a normal line with no extra paragraph spacing', () => {
    const body = plainTextToSyncedBodyJson('A\nB')
    const para = (body.content as { formatting: Record<string, number> }[])[0]
    expect(para.formatting.spaceBefore).toBe(0)
    expect(para.formatting.spaceAfter).toBe(0)
    expect(para.formatting.lineSpacing).toBe(360)
  })

  it('keeps a single empty paragraph for empty string', () => {
    const body = plainTextToSyncedBodyJson('')
    expect((body.content as unknown[]).length).toBe(1)
    expect(body.plainFallback).toBe('')
  })

  it('attaches EigenPal comments + range markers around quoted text', () => {
    const body = plainTextToSyncedBodyJson('Hello asdfasdf world')
    const next = attachFormCommentsToBody(body, [
      {
        id: 'c1',
        text: 'woah there',
        quote: 'asdfasdf',
        resolved: false,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    const comments = next.comments as { id: number; content: unknown[] }[]
    expect(comments).toHaveLength(1)
    expect(comments[0].id).toBe(1)
    const para = (next.content as { content: { type: string; id?: number }[] }[])[0]
    const types = para.content.map((c) => c.type)
    expect(types).toContain('commentRangeStart')
    expect(types).toContain('commentRangeEnd')
  })

  it('round-trips EigenPal comments back to TipTap threads + HTML marks', () => {
    const body = attachFormCommentsToBody(
      plainTextToSyncedBodyJson('Hello asdfasdf world'),
      [
        {
          id: 'c1',
          text: 'woah there',
          quote: 'asdfasdf',
          resolved: false,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    )
    const threads = extractFormCommentsFromEigenBody(body)
    expect(threads).toHaveLength(1)
    expect(threads[0].text).toBe('woah there')
    expect(threads[0].quote).toBe('asdfasdf')
    const html = applyFormCommentsToHtml(plainTextToHtml('Hello asdfasdf world'), threads)
    expect(html).toContain('data-doc-comment-id=')
    expect(html).toContain('data-doc-comment-text="woah there"')
    expect(html).toContain('asdfasdf')
  })

  it('keeps two comments on the same quote, including a reply', () => {
    const body = attachFormCommentsToBody(plainTextToSyncedBodyJson('hoyoon@stanford.edu'), [
      {
        id: 'a',
        text: 'Is this my real email?',
        quote: 'hoyoon@stanford.edu',
        author: 'hoyoon',
        updatedAt: '2026-12-08T05:29:00.000Z',
      },
      {
        id: 'b',
        text: 'heh yeah',
        quote: 'hoyoon@stanford.edu',
        author: 'hoyoon',
        updatedAt: '2026-12-08T05:32:00.000Z',
        replies: [
          {
            id: 'r1',
            text: 'yes it is',
            author: 'sam',
            createdAt: '2026-12-08T05:33:00.000Z',
          },
        ],
      },
    ])
    const comments = body.comments as { id: number; parentId?: number; author?: string }[]
    expect(comments.filter((c) => c.parentId == null)).toHaveLength(2)
    const reply = comments.find((c) => c.parentId != null)
    expect(reply?.author).toBe('sam')
    expect(comments.some((c) => c.id === reply?.parentId && c.parentId == null)).toBe(true)

    const threads = extractFormCommentsFromEigenBody(body)
    expect(threads).toHaveLength(2)
    const withReply = threads.find((t) => t.text === 'heh yeah')
    expect(withReply?.replies?.[0]?.text).toBe('yes it is')
    expect(withReply?.replies?.[0]?.author).toBe('sam')
    expect(withReply?.quote).toBe('hoyoon@stanford.edu')
    expect(threads.filter((t) => t.quote === 'hoyoon@stanford.edu')).toHaveLength(2)

    const html = applyFormCommentsToHtml(plainTextToHtml('hoyoon@stanford.edu'), threads)
    expect(html.match(/data-doc-comment-id="/g)).toHaveLength(2)
    expect(html).toContain('data-doc-comment-replies="')
    expect(html).toContain('yes it is')
    expect(html).not.toMatch(/="[^"]*<span/)
  })

  it('does not treat a doc-editor reply range as its own thread', () => {
    const body = attachFormCommentsToBody(plainTextToSyncedBodyJson('Hello alpha world'), [
      {
        id: 'c1',
        text: 'root note',
        quote: 'alpha',
        author: 'hoyoon',
        updatedAt: '2026-01-01T00:00:00.000Z',
        replies: [{ id: 'r1', text: 'same here', author: 'sam', createdAt: '2026-01-02T00:00:00.000Z' }],
      },
    ])
    const comments = body.comments as { id: number; parentId?: number }[]
    const parent = comments.find((c) => c.parentId == null)!
    const reply = comments.find((c) => c.parentId != null)!
    const para = (body.content as { content: Record<string, unknown>[] }[])[0]!
    const items = para.content
    const startAt = items.findIndex((item) => item.type === 'commentRangeStart' && item.id === parent.id)
    const endAt = items.findIndex((item) => item.type === 'commentRangeEnd' && item.id === parent.id)
    para.content = [
      ...items.slice(0, startAt + 1),
      { type: 'commentRangeStart', id: reply.id },
      ...items.slice(startAt + 1, endAt + 1),
      { type: 'commentRangeEnd', id: reply.id },
      ...items.slice(endAt + 1),
    ]
    const threads = extractFormCommentsFromEigenBody(body)
    expect(threads).toHaveLength(1)
    expect(threads[0]?.text).toBe('root note')
    expect(threads[0]?.quote).toBe('alpha')
    expect(threads[0]?.replies?.map((r) => r.text)).toEqual(['same here'])
  })

  it('places overlapping quotes without writing spans into attributes', () => {
    const html = applyFormCommentsToHtml(plainTextToHtml('Hello world today'), [
      { id: 'long', text: 'see world in Hello world', quote: 'Hello world' },
      { id: 'short', text: 'just world', quote: 'world' },
    ])
    expect(html).toContain('data-doc-comment-id="long"')
    expect(html).toContain('data-doc-comment-id="short"')
    expect(html).not.toMatch(/="[^"]*<span/)
    const body = attachFormCommentsToBody(plainTextToSyncedBodyJson('Hello world today'), [
      { id: 'long', text: 'see world in Hello world', quote: 'Hello world' },
      { id: 'short', text: 'just world', quote: 'world' },
    ])
    const para = (body.content as { content: { type: string; id?: number }[] }[])[0]!
    const starts = para.content.filter((item) => item.type === 'commentRangeStart')
    expect(starts).toHaveLength(2)
  })

  it('gives repeated quotes their own highlights when the text repeats', () => {
    const html = applyFormCommentsToHtml(plainTextToHtml('alpha and alpha'), [
      { id: 'first', text: 'one', quote: 'alpha' },
      { id: 'second', text: 'two', quote: 'alpha' },
    ])
    expect(html.match(/data-doc-comment-id="/g)).toHaveLength(2)
    const first = html.indexOf('data-doc-comment-id="first"')
    const second = html.indexOf('data-doc-comment-id="second"')
    expect(first).toBeGreaterThan(-1)
    expect(second).toBeGreaterThan(first)
    expect(html.slice(0, second).match(/alpha/g)?.length).toBe(1)
  })

  it('reads a field comment after sync-v3 style compaction', () => {
    const body = {
      _syncV: 3,
      _styles: { s0: { bold: true, fontSize: 30 } },
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'run',
              styleId: 's0',
              content: [{ type: 'text', text: 'Email Address' }],
            },
          ],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'commentRangeStart', id: 1 },
            {
              type: 'run',
              content: [{ type: 'text', text: 'hoyoon@stanford.edu' }],
            },
            { type: 'commentRangeEnd', id: 1 },
          ],
        },
      ],
      comments: [
        {
          id: 1,
          author: 'hoyoon',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'run', content: [{ type: 'text', text: 'Hello! I hope this works' }] },
              ],
            },
          ],
        },
      ],
    }
    const plain = plainTextFromEigenBody(body)
    expect(plain).toContain('## Email Address')
    expect(extractFormSectionPlain(plain, 'Email Address')).toBe('hoyoon@stanford.edu')
    const threads = extractFormCommentsFromEigenBody(body)
    expect(selectFormCommentsForField(threads, ['hoyoon@stanford.edu'])).toEqual([
      expect.objectContaining({
        text: 'Hello! I hope this works',
        quote: 'hoyoon@stanford.edu',
        author: 'hoyoon',
      }),
    ])
    expect(selectFormCommentsForField(threads, ['Hoyoon Song'])).toEqual([])
  })

  it('stamps the account name when a comment was saved as You', () => {
    const body = attachFormCommentsToBody(
      plainTextToSyncedBodyJson('Branner'),
      [{ id: 'c1', text: "I'm a Branner RA", quote: 'Branner', author: 'You' }],
      'hoyoon',
    )
    const comments = body.comments as { author: string }[]
    expect(comments[0]?.author).toBe('hoyoon')
  })

  it('extracts ## section plaintext from a form page', () => {
    const page = '## Answer (1)\n\nfirst\n\n## Answer (2)\n\nsecond line'
    expect(extractFormSectionPlain(page, 'Answer')).toBe('first')
    expect(extractFormSectionPlain(page, 'Answer (2)')).toBe('second line')
  })
})
