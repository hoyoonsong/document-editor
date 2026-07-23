import { describe, expect, it } from 'vitest'
import {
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
})
