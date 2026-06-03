import { supabase } from './supabaseClient'
import type { BlockPatch } from '../documentRevisionLog'
import type { Json } from '../types/database'

export type RevisionCheckpointRow = {
  revision: number
  body_hash: string | null
  preview_text: string | null
  storage_path: string | null
  byte_size: number
  display_name: string | null
  is_named: boolean
  created_at: string
}

export type RevisionDeltaRow = {
  revision: number
  parent_revision: number
  patch_json: BlockPatch | null
  body_hash: string | null
  byte_size: number
  created_at: string
}

export function revisionStoragePath(
  userId: string,
  documentId: string,
  revision: number,
): string {
  return `${userId}/${documentId}/rev/${revision}.json`
}

export async function appendDocumentRevisionDelta(args: {
  documentId: string
  baseRevision: number
  patch: BlockPatch
  bodyHash: string
  byteSize: number
}): Promise<{ revision: number | null; conflict: boolean; error?: string }> {
  const { data, error } = await supabase.rpc('append_document_revision_delta', {
    p_document_id: args.documentId,
    p_base_revision: args.baseRevision,
    p_patch: args.patch as unknown as Json,
    p_body_hash: args.bodyHash,
    p_byte_size: args.byteSize,
  })
  if (error) {
    const conflict =
      error.code === '40001' || error.message.includes('revision conflict')
    return { revision: null, conflict, error: error.message }
  }
  const revision = typeof data === 'number' ? data : Number(data)
  return {
    revision: Number.isFinite(revision) ? revision : null,
    conflict: false,
  }
}

export async function recordDocumentRevisionCheckpoint(args: {
  documentId: string
  bodyHash: string
  previewText?: string | null
  storagePath: string
  byteSize: number
  checkpointBody?: Json | null
  /** Server-side minimum seconds since last checkpoint (default 60). */
  minIntervalSeconds?: number
}): Promise<{ revision: number | null; skipped?: boolean; error?: string }> {
  const { data, error } = await supabase.rpc(
    'record_document_revision_checkpoint',
    {
      p_document_id: args.documentId,
      p_body_hash: args.bodyHash,
      p_preview_text: args.previewText ?? null,
      p_storage_path: args.storagePath,
      p_byte_size: args.byteSize,
      p_min_interval_seconds: args.minIntervalSeconds ?? 60,
      p_checkpoint_body: args.checkpointBody ?? null,
    },
  )
  if (error) return { revision: null, error: error.message }
  const revision = typeof data === 'number' ? data : Number(data)
  const rev = Number.isFinite(revision) ? revision : null
  return { revision: rev, skipped: rev == null }
}

export async function listRevisionCheckpoints(
  documentId: string,
  limit = 80,
  namedOnly = false,
): Promise<{ rows: RevisionCheckpointRow[]; error?: string }> {
  const { data, error } = await supabase.rpc(
    'list_document_revision_checkpoints',
    {
      p_document_id: documentId,
      p_limit: limit,
      p_named_only: namedOnly,
    },
  )
  if (error) return { rows: [], error: error.message }
  const rows = (data ?? []) as RevisionCheckpointRow[]
  return {
    rows: rows.map((r) => ({
      ...r,
      display_name: r.display_name ?? null,
      is_named: r.is_named ?? false,
    })),
  }
}

export async function nameDocumentRevision(args: {
  documentId: string
  revision: number
  displayName: string
}): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase.rpc('name_document_revision', {
    p_document_id: args.documentId,
    p_revision: args.revision,
    p_display_name: args.displayName.trim(),
  })
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

export async function listRevisionDeltas(
  documentId: string,
  afterRevision: number,
  throughRevision: number,
): Promise<{ rows: RevisionDeltaRow[]; error?: string }> {
  const { data, error } = await supabase.rpc('list_document_revision_deltas', {
    p_document_id: documentId,
    p_after_revision: afterRevision,
    p_through_revision: throughRevision,
  })
  if (error) return { rows: [], error: error.message }
  const rows = (data ?? []) as Array<{
    revision: number
    parent_revision: number
    patch_json: Json | null
    body_hash: string | null
    byte_size: number
    created_at: string
  }>
  return {
    rows: rows.map((r) => ({
      revision: Number(r.revision),
      parent_revision: Number(r.parent_revision),
      patch_json: (r.patch_json ?? null) as BlockPatch | null,
      body_hash: r.body_hash,
      byte_size: r.byte_size,
      created_at: r.created_at,
    })),
  }
}

export async function uploadRevisionCheckpointBody(
  storagePath: string,
  body: Json,
): Promise<{ ok: boolean; error?: string }> {
  const payload = JSON.stringify(body)
  const blob = new Blob([payload], { type: 'application/json' })
  const { error } = await supabase.storage
    .from('documents')
    .upload(storagePath, blob, {
      upsert: true,
      contentType: 'application/json',
    })
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

export async function downloadRevisionCheckpointBody(
  storagePath: string,
): Promise<{ body: Json | null; error?: string }> {
  const { data, error } = await supabase.storage
    .from('documents')
    .download(storagePath)
  if (error || !data) return { body: null, error: error?.message ?? 'missing' }
  try {
    const text = await data.text()
    return { body: JSON.parse(text) as Json }
  } catch (e) {
    return {
      body: null,
      error: e instanceof Error ? e.message : 'parse failed',
    }
  }
}

/** Load checkpoint body from DB first (reliable preview), then Storage. */
export async function loadRevisionCheckpointBody(
  documentId: string,
  revision: number,
  storagePath: string | null,
): Promise<{ body: Json | null; error?: string }> {
  const { data: dbBody, error: rpcErr } = await supabase.rpc(
    'get_document_revision_checkpoint_body',
    {
      p_document_id: documentId,
      p_revision: revision,
    },
  )
  if (
    !rpcErr &&
    dbBody != null &&
    typeof dbBody === 'object' &&
    !(dbBody as { _truncated?: boolean })._truncated
  ) {
    return { body: dbBody as Json }
  }

  if (storagePath) {
    const fromStorage = await downloadRevisionCheckpointBody(storagePath)
    if (fromStorage.body) return fromStorage
    return {
      body: null,
      error:
        fromStorage.error ??
        'Version file not found in storage (older entries may be unavailable).',
    }
  }

  return {
    body: null,
    error:
      rpcErr?.message ??
      'No saved content for this version. New versions will preview after the latest update.',
  }
}

export async function fetchDocumentRevisionHead(
  documentId: string,
): Promise<{
  revisionHead: number
  revisionCheckpoint: number
  error?: string
}> {
  const { data, error } = await supabase
    .from('documents')
    .select('revision_head, revision_checkpoint')
    .eq('id', documentId)
    .maybeSingle()
  if (error || !data) {
    return { revisionHead: 0, revisionCheckpoint: 0, error: error?.message }
  }
  const row = data as {
    revision_head?: unknown
    revision_checkpoint?: unknown
  }
  const head = Number(row.revision_head ?? 0)
  const cp = Number(row.revision_checkpoint ?? 0)
  return {
    revisionHead: Number.isFinite(head) ? head : 0,
    revisionCheckpoint: Number.isFinite(cp) ? cp : 0,
  }
}
