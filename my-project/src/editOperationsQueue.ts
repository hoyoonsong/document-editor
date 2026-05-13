import { get, set } from 'idb-keyval'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { EditOperationInsert } from './editTelemetryPlugin'

const IDB_KEY = 'pending-flagged-events-v1'

const MAX_PAYLOAD_CHARS = 48_000

/** Merge consecutive same-kind rows for the same doc/session before insert. */
export function mergeEditOperationsForInsert(
  rows: EditOperationInsert[],
): EditOperationInsert[] {
  if (rows.length === 0) return []
  const sorted = [...rows].sort((a, b) => a.seq - b.seq)
  const out: EditOperationInsert[] = []
  let cur: EditOperationInsert | null = null

  const mergeSteps = (
    a: unknown[] | null | undefined,
    b: unknown[] | null | undefined,
  ): unknown[] | null => {
    const xs = [...(a ?? []), ...(b ?? [])]
    return xs.length > 0 ? xs : null
  }

  for (const row of sorted) {
    if (
      cur &&
      row.origin === cur.origin &&
      cur.document_id === row.document_id &&
      cur.user_id === row.user_id &&
      cur.session_id === row.session_id
    ) {
      cur.steps_json = mergeSteps(
        cur.steps_json as unknown[] | null,
        row.steps_json as unknown[] | null,
      )
      const previews = [
        ...(((cur.meta?.insertedTextPreviews as string[] | undefined) ??
          (typeof cur.meta?.insertedTextPreview === 'string'
            ? [cur.meta.insertedTextPreview]
            : [])) as string[]),
        ...(typeof row.meta?.insertedTextPreview === 'string'
          ? [row.meta.insertedTextPreview]
          : []),
      ]
      cur.meta = {
        ...(cur.meta ?? {}),
        mergedBatch: ((cur.meta?.mergedBatch as number) ?? 1) + 1,
        ...(previews.length > 0 ? { insertedTextPreviews: previews } : {}),
      }
      continue
    }
    if (cur) out.push(cur)
    cur = { ...row }
  }
  if (cur) out.push(cur)
  return out
}

function capPayload(
  p: Record<string, unknown>,
): Record<string, unknown> {
  const raw = JSON.stringify(p)
  if (raw.length <= MAX_PAYLOAD_CHARS) return p
  return {
    session_id: p.session_id,
    seq: p.seq,
    steps_json: null,
    meta: {
      ...(typeof p.meta === 'object' && p.meta ? p.meta : {}),
      stepsTruncated: true,
    },
  }
}

async function insertFlaggedRows(
  supabase: SupabaseClient,
  merged: EditOperationInsert[],
) {
  const rows = merged.map((r) => ({
    document_id: r.document_id,
    user_id: r.user_id,
    kind: r.origin,
    payload: capPayload({
      session_id: r.session_id,
      seq: r.seq,
      steps_json: r.steps_json,
      meta: r.meta,
    }),
  }))
  return supabase.from('document_flagged_events').insert(rows)
}

export async function persistQueueFail(rows: EditOperationInsert[]) {
  const prev = (await get<EditOperationInsert[]>(IDB_KEY)) ?? []
  await set(IDB_KEY, [...prev, ...rows])
}

async function drainStoredQueueAfterSuccess(supabase: SupabaseClient) {
  const pending = (await get<EditOperationInsert[]>(IDB_KEY)) ?? []
  if (pending.length === 0) return
  const merged = mergeEditOperationsForInsert(pending)
  const { error } = await insertFlaggedRows(supabase, merged)
  if (!error) await set(IDB_KEY, [])
}

export async function drainStoredQueue(supabase: SupabaseClient) {
  await drainStoredQueueAfterSuccess(supabase)
}

/** Flush notable (non-typing) editor events to document_flagged_events — one DB row per batch chunk. */
export async function flushEditOperations(
  supabase: SupabaseClient,
  rows: EditOperationInsert[],
) {
  if (rows.length === 0) return { ok: true as const }
  const merged = mergeEditOperationsForInsert(rows)
  const { error } = await insertFlaggedRows(supabase, merged)
  if (error) {
    console.warn('document_flagged_events:', error.message)
    await persistQueueFail(rows)
    return { ok: false as const, error }
  }
  await drainStoredQueueAfterSuccess(supabase)
  return { ok: true as const }
}
