import {
  bodyJsonHasEditorContent,
  measureSyncPayload,
  plainTextFromDocBodyJson,
} from '../documentBodySync'
import type { Json } from '../types/database'

/**
 * User-facing version history only (autosave is separate: doc_body_json + .docx).
 * Google Docs groups visible versions about every minute while editing.
 */
export const HISTORY_ACTIVE_EDIT_INTERVAL_MS = 60 * 1000

/** When leaving the document — still throttled, but sooner than waiting another minute. */
export const HISTORY_CHECKPOINT_LEAVE_MIN_MS = 90 * 1000

/**
 * Large paste / restructure — allow sooner than the 1-minute tick, with light anti-spam.
 */
export const HISTORY_SIGNIFICANT_DEBOUNCE_MS = 30 * 1000

export type HistoryChangeMetrics = {
  plainTextChars: number
  blockCount: number
  bodyBytes: number
}

export function measureHistoryBody(
  body: Json | Record<string, unknown> | null,
): HistoryChangeMetrics | null {
  if (!bodyJsonHasEditorContent(body as Json)) return null
  const o = body as Record<string, unknown>
  const content = o.content
  const blockCount = Array.isArray(content) ? content.length : 0
  const plainTextChars = plainTextFromDocBodyJson(body as unknown as Json).length
  return {
    plainTextChars,
    blockCount,
    bodyBytes: measureSyncPayload(o).bytes,
  }
}

/**
 * Milestone-worthy change vs last saved version (paste, section add, large rewrite).
 * Tuned toward paragraph-scale edits like Docs' visible history entries.
 */
export function isSignificantHistoryChange(
  prev: HistoryChangeMetrics | null,
  next: HistoryChangeMetrics,
): boolean {
  if (!prev) return true

  const charDelta = Math.abs(next.plainTextChars - prev.plainTextChars)
  const blockDelta = Math.abs(next.blockCount - prev.blockCount)
  const byteDelta = Math.abs(next.bodyBytes - prev.bodyBytes)

  if (charDelta >= 180) return true
  if (blockDelta >= 1) return true
  if (byteDelta >= 18_000) return true

  if (prev.plainTextChars > 0 && charDelta / prev.plainTextChars >= 0.12) {
    return true
  }

  return false
}

export function shouldRecordHistoryCheckpoint(args: {
  bodyHash: string
  lastHash: string | null
  lastRecordedAtMs: number | null
  significant?: boolean
  nowMs?: number
  force?: boolean
}): boolean {
  const now = args.nowMs ?? Date.now()
  if (!args.bodyHash) return false
  if (args.lastHash != null && args.lastHash === args.bodyHash) return false

  if (args.lastRecordedAtMs == null) return true

  if (args.significant) {
    return now - args.lastRecordedAtMs >= HISTORY_SIGNIFICANT_DEBOUNCE_MS
  }

  const minMs = args.force
    ? HISTORY_CHECKPOINT_LEAVE_MIN_MS
    : HISTORY_ACTIVE_EDIT_INTERVAL_MS

  return now - args.lastRecordedAtMs >= minMs
}

export function historyCheckpointMinIntervalSec(args: {
  significant?: boolean
  force?: boolean
}): number {
  if (args.significant) {
    return Math.max(1, Math.floor(HISTORY_SIGNIFICANT_DEBOUNCE_MS / 1000))
  }
  if (args.force) {
    return Math.floor(HISTORY_CHECKPOINT_LEAVE_MIN_MS / 1000)
  }
  return Math.floor(HISTORY_ACTIVE_EDIT_INTERVAL_MS / 1000)
}
