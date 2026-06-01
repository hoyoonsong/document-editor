import { get, set } from 'idb-keyval'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { EditOperationInsert } from './editTelemetryPlugin'
import { enrichExternalPasteSources } from './pasteSourceEnrich'
import { pasteSourceLog } from './pasteSourceLog'

const IDB_KEY = 'pending-flagged-events-v1'

const MAX_PAYLOAD_CHARS = 48_000

function sourceUrlsFromMeta(meta: Record<string, unknown> | null | undefined): string[] {
  if (!meta) return []
  const many = meta.sourcePageUrls
  if (Array.isArray(many)) {
    return many.filter((u): u is string => typeof u === 'string')
  }
  const one = meta.sourcePageUrl
  return typeof one === 'string' ? [one] : []
}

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
      const sourceUrls = [
        ...sourceUrlsFromMeta(cur.meta),
        ...(typeof row.meta?.sourcePageUrl === 'string'
          ? [row.meta.sourcePageUrl]
          : []),
      ]
      const sourcePageUrl = sourceUrls.find((u) => typeof u === 'string') ?? null
      cur.meta = {
        ...(cur.meta ?? {}),
        mergedBatch: ((cur.meta?.mergedBatch as number) ?? 1) + 1,
        ...(previews.length > 0 ? { insertedTextPreviews: previews } : {}),
        ...(sourceUrls.length > 0 ? { sourcePageUrls: sourceUrls } : {}),
        ...(sourcePageUrl ? { sourcePageUrl } : {}),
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
  const rows = merged.map((r) => {
    const sourcePageUrl =
      sourceUrlsFromMeta(r.meta).find((u) => u.length > 0) ??
      (typeof r.meta?.sourcePageUrl === 'string' ? r.meta.sourcePageUrl : null)
    return {
      document_id: r.document_id,
      user_id: r.user_id,
      kind: r.origin,
      source_page_url: sourcePageUrl,
      payload: capPayload({
        session_id: r.session_id,
        seq: r.seq,
        steps_json: r.steps_json,
        meta: r.meta,
        ...(sourcePageUrl ? { source_page_url: sourcePageUrl } : {}),
      }),
    }
  })
  for (const row of rows) {
    if (row.kind !== 'external_paste') continue
    const payload = row.payload as Record<string, unknown> | null
    const meta =
      payload?.meta && typeof payload.meta === 'object'
        ? (payload.meta as Record<string, unknown>)
        : null
    pasteSourceLog('supabase:insert', {
      source_page_url: row.source_page_url ?? '(null)',
      metaSourcePageUrl: meta?.sourcePageUrl ?? '(none)',
    })
  }
  const { data, error } = await supabase
    .from('document_flagged_events')
    .insert(rows)
    .select('id,source_page_url')

  if (error) {
    pasteSourceLog('supabase:error', { message: error.message })
  } else if (data?.length) {
    pasteSourceLog('supabase:ok', {
      rows: data.map((r) => ({
        id: r.id,
        source_page_url: r.source_page_url ?? '(null)',
      })),
    })
  }

  return { data, error }
}

export async function persistQueueFail(rows: EditOperationInsert[]) {
  const prev = (await get<EditOperationInsert[]>(IDB_KEY)) ?? []
  await set(IDB_KEY, [...prev, ...rows])
}

async function drainStoredQueueAfterSuccess(supabase: SupabaseClient) {
  const pending = (await get<EditOperationInsert[]>(IDB_KEY)) ?? []
  if (pending.length === 0) return
  const enriched = await enrichExternalPasteSources(pending)
  const merged = mergeEditOperationsForInsert(enriched)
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
  const enriched = await enrichExternalPasteSources(rows)
  const merged = mergeEditOperationsForInsert(enriched)
  const { error } = await insertFlaggedRows(supabase, merged)
  if (error) {
    console.warn('document_flagged_events:', error.message, error)
    await persistQueueFail(rows)
    return { ok: false as const, error }
  }
  await drainStoredQueueAfterSuccess(supabase)
  return { ok: true as const }
}
