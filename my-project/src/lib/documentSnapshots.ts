import { supabase } from './supabaseClient'
import type { Json } from '../types/database'

export type DocumentSnapshotRow = {
  id: string
  document_id: string
  storage_revision: number
  text_sync_revision: number | null
  title: string | null
  body_json: Json | null
  created_at: string
}

export async function recordDocumentSnapshot(args: {
  documentId: string
  storageRevision: number
  textSyncRevision?: number | null
  title?: string | null
  bodyJson?: Json | null
}): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc('record_document_snapshot', {
    p_document_id: args.documentId,
    p_storage_revision: args.storageRevision,
    p_text_sync_revision: args.textSyncRevision ?? null,
    p_title: args.title ?? null,
    p_body: args.bodyJson ?? null,
  })
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'snapshot not recorded' }
  return { ok: true }
}

export async function listDocumentSnapshots(
  documentId: string,
  limit = 40,
): Promise<{ rows: DocumentSnapshotRow[]; error?: string }> {
  const { data, error } = await supabase
    .from('document_snapshots')
    .select(
      'id,document_id,storage_revision,text_sync_revision,title,body_json,created_at',
    )
    .eq('document_id', documentId)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) return { rows: [], error: error.message }
  return { rows: (data ?? []) as DocumentSnapshotRow[] }
}
