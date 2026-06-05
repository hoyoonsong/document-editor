import { describe, expect, it } from 'vitest'
import { simplifyAssistantText } from './lib/reportAgentText'

describe('simplifyAssistantText', () => {
  it('strips paragraph ids from suggestions', () => {
    const raw =
      '1. **politics**:\n- **Paragraph 7A612520**: Replace "politics" with "government".'
    expect(simplifyAssistantText(raw)).toBe(
      '1. **politics**:\n- Replace "politics" with "government".',
    )
  })
})
