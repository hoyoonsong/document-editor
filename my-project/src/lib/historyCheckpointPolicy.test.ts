import { describe, expect, it } from 'vitest'
import {
  HISTORY_ACTIVE_EDIT_INTERVAL_MS,
  HISTORY_SIGNIFICANT_DEBOUNCE_MS,
  isSignificantHistoryChange,
  measureHistoryBody,
  shouldRecordHistoryCheckpoint,
} from './historyCheckpointPolicy'

describe('historyCheckpointPolicy', () => {
  it('detects paragraph-scale change as significant', () => {
    const prev = { plainTextChars: 100, blockCount: 2, bodyBytes: 5000 }
    const next = { plainTextChars: 350, blockCount: 2, bodyBytes: 8000 }
    expect(isSignificantHistoryChange(prev, next)).toBe(true)
  })

  it('ignores tiny edits', () => {
    const prev = { plainTextChars: 1000, blockCount: 5, bodyBytes: 20_000 }
    const next = { plainTextChars: 1010, blockCount: 5, bodyBytes: 20_100 }
    expect(isSignificantHistoryChange(prev, next)).toBe(false)
  })

  it('allows significant save before the 1-minute tick', () => {
    const now = Date.now()
    expect(
      shouldRecordHistoryCheckpoint({
        bodyHash: 'b',
        lastHash: 'a',
        lastRecordedAtMs: now - 45_000,
        significant: true,
        nowMs: now,
      }),
    ).toBe(true)
    expect(
      shouldRecordHistoryCheckpoint({
        bodyHash: 'b',
        lastHash: 'a',
        lastRecordedAtMs: now - 45_000,
        significant: false,
        nowMs: now,
      }),
    ).toBe(false)
  })

  it('debounces significant saves within 30s', () => {
    const now = Date.now()
    expect(
      shouldRecordHistoryCheckpoint({
        bodyHash: 'c',
        lastHash: 'b',
        lastRecordedAtMs: now - 10_000,
        significant: true,
        nowMs: now,
      }),
    ).toBe(false)
  })

  it('allows routine save after ~1 minute (Google Docs cadence)', () => {
    const now = Date.now()
    expect(
      shouldRecordHistoryCheckpoint({
        bodyHash: 'b',
        lastHash: 'a',
        lastRecordedAtMs: now - HISTORY_ACTIVE_EDIT_INTERVAL_MS - 1,
        nowMs: now,
      }),
    ).toBe(true)
  })

  it('measures body metrics from json', () => {
    const m = measureHistoryBody({
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'run',
              content: [{ type: 'text', text: 'Hello world' }],
            },
          ],
        },
      ],
    } as never)
    expect(m?.plainTextChars).toBeGreaterThan(5)
    expect(m?.blockCount).toBe(1)
  })

  it('uses Google-like debounce constants', () => {
    expect(HISTORY_ACTIVE_EDIT_INTERVAL_MS).toBe(60_000)
    expect(HISTORY_SIGNIFICANT_DEBOUNCE_MS).toBe(30_000)
  })
})
