import { describe, expect, it } from 'vitest'
import { buildFormPagePlain, parseFormPagePlain } from './formPageSections'

describe('formPageSections', () => {
  it('builds and parses ## field sections', () => {
    const plain = buildFormPagePlain([
      { fieldKey: 'a', label: 'Long Answer (1)', text: 'Hello', order: 1 },
      { fieldKey: 'b', label: 'Long Answer (2)', text: 'World\nLine2', order: 2 },
    ])
    expect(plain).toContain('## Long Answer (1)')
    expect(plain).toContain('Hello')
    expect(plain).toContain('## Long Answer (2)')
    const parsed = parseFormPagePlain(plain)
    expect(parsed).toHaveLength(2)
    expect(parsed[0]).toEqual({ label: 'Long Answer (1)', text: 'Hello' })
    expect(parsed[1]).toEqual({ label: 'Long Answer (2)', text: 'World\nLine2' })
  })

  it('disambiguates duplicate labels so sections stay separate', () => {
    const plain = buildFormPagePlain([
      { fieldKey: 'a', label: 'Long Answer', text: 'one', order: 0 },
      { fieldKey: 'b', label: 'Long Answer', text: 'two', order: 1 },
    ])
    expect(plain).toContain('## Long Answer (1)')
    expect(plain).toContain('## Long Answer (2)')
    expect(plain).toContain('one')
    expect(plain).toContain('two')
  })
})
