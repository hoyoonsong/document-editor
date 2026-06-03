import { describe, expect, it } from 'vitest'
import {
  buildVersionChangeSummary,
  dedupeCheckpointsByHash,
  diffWordSpans,
} from './versionHistoryDiff'

describe('versionHistoryDiff', () => {
  it('dedupes identical body hashes', () => {
    const rows = [
      { revision: 3, body_hash: 'abc' },
      { revision: 2, body_hash: 'abc' },
      { revision: 1, body_hash: 'def' },
    ]
    expect(dedupeCheckpointsByHash(rows)).toHaveLength(2)
  })

  it('summarizes word-level changes', () => {
    const { added, removed } = diffWordSpans('hello world', 'hello brave world')
    expect(removed).toEqual([])
    expect(added.join('')).toContain('brave')
    const summary = buildVersionChangeSummary(
      { content: [{ type: 'paragraph', content: [] }] } as never,
      {
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'run',
                content: [{ type: 'text', text: 'hello brave world' }],
              },
            ],
          },
        ],
      } as never,
    )
    expect(summary.changeCount).toBeGreaterThan(0)
    expect(summary.previewPlain.length).toBeLessThanOrEqual(281)
  })
})
