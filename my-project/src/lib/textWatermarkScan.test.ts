import { describe, expect, it } from 'vitest'
import {
  hashTextForWatermarkCache,
  scanUnicodeWatermarks,
  unicodeWatermarkFindingCount,
} from './textWatermarkScan'

describe('scanUnicodeWatermarks', () => {
  it('returns no spans for clean prose', () => {
    const r = scanUnicodeWatermarks(
      'The quick brown fox jumps over the lazy dog.',
    )
    expect(r.spans).toEqual([])
    expect(unicodeWatermarkFindingCount(r)).toBe(0)
  })

  it('does not flag ordinary non-breaking spaces alone', () => {
    const r = scanUnicodeWatermarks('Hello\u00A0world and more text here.')
    expect(r.spans.filter((s) => s.kind === 'suspicious_space')).toEqual([])
  })

  it('detects zero-width spaces', () => {
    const text = `Visible\u200Bhidden\u200Bmarks`
    const r = scanUnicodeWatermarks(text)
    expect(r.counts.zero_width).toBe(2)
    expect(r.spans.some((s) => s.kind === 'zero_width')).toBe(true)
    expect(r.spans[0]?.label).toMatch(/Invisible/i)
  })

  it('detects BOM', () => {
    const r = scanUnicodeWatermarks('\uFEFFHello world')
    expect(r.counts.bom).toBe(1)
    expect(r.spans.some((s) => s.kind === 'bom')).toBe(true)
  })

  it('detects bidi control characters', () => {
    const r = scanUnicodeWatermarks('safe\u202Eevil')
    expect(r.counts.bidi_control).toBe(1)
    expect(r.spans.some((s) => s.kind === 'bidi_control')).toBe(true)
  })

  it('flags NNBSP only when frequent enough', () => {
    const sparse = scanUnicodeWatermarks('a\u202Fb c')
    expect(sparse.spans.filter((s) => s.kind === 'suspicious_space')).toEqual(
      [],
    )

    const dense = scanUnicodeWatermarks('a\u202Fb\u202Fc\u202Fd\u202Fe')
    expect(dense.counts.suspicious_space).toBeGreaterThanOrEqual(3)
    expect(dense.spans.some((s) => s.kind === 'suspicious_space')).toBe(true)
  })

  it('flags soft hyphens when there are several', () => {
    const few = scanUnicodeWatermarks('co\u00ADoperate')
    expect(few.spans.filter((s) => s.kind === 'suspicious_space')).toEqual([])

    const many = scanUnicodeWatermarks('a\u00ADb\u00ADc\u00ADd')
    expect(many.counts.suspicious_space).toBe(3)
  })

  it('detects Cyrillic lookalikes mixed into Latin tokens', () => {
    // "attack" with Cyrillic а (U+0430) twice
    const text = `This is ${'\u0430'}tt${'\u0430'}ck vector here`
    const r = scanUnicodeWatermarks(text)
    expect(r.spans.some((s) => s.kind === 'homoglyph')).toBe(true)
  })

  it('expands invisible hits so highlights have visible context', () => {
    const text = 'abc\u200Bdef'
    const r = scanUnicodeWatermarks(text)
    const span = r.spans.find((s) => s.kind === 'zero_width')
    expect(span).toBeTruthy()
    expect(span!.end - span!.start).toBeGreaterThan(1)
  })
})

describe('hashTextForWatermarkCache', () => {
  it('is stable for the same input', () => {
    expect(hashTextForWatermarkCache('hello')).toBe(
      hashTextForWatermarkCache('hello'),
    )
  })

  it('differs for different inputs', () => {
    expect(hashTextForWatermarkCache('hello')).not.toBe(
      hashTextForWatermarkCache('world'),
    )
  })
})
