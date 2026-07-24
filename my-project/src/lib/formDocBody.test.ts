import { describe, expect, it } from 'vitest'
import {
  attachFormCommentsToBody,
  applyFormCommentsToHtml,
  extractFormCommentsFromEigenBody,
  extractFormSectionPlain,
  plainTextToHtml,
  plainTextToSyncedBodyJson,
  htmlToPlainText,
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

  it('round-trips plain text through html helpers', () => {
    const html = plainTextToHtml('A\nB')
    expect(html).toContain('<p>A</p>')
    expect(htmlToPlainText(html)).toBe('A\nB')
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

  it('extracts ## section plaintext from a form page', () => {
    const page = '## Answer (1)\n\nfirst\n\n## Answer (2)\n\nsecond line'
    expect(extractFormSectionPlain(page, 'Answer')).toBe('first')
    expect(extractFormSectionPlain(page, 'Answer (2)')).toBe('second line')
  })
})
