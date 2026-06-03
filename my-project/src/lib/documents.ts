import { supabase } from './supabaseClient'

export const TRASH_RETENTION_DAYS = 30

/** Days until permanent purge (0 if already past retention). */
export function daysUntilPermanentDelete(deletedAt: string): number {
  const deletedMs = new Date(deletedAt).getTime()
  if (Number.isNaN(deletedMs)) return TRASH_RETENTION_DAYS
  const purgeMs = deletedMs + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000
  return Math.max(0, Math.ceil((purgeMs - Date.now()) / (24 * 60 * 60 * 1000)))
}

export function trashPurgeLabel(deletedAt: string): string {
  const days = daysUntilPermanentDelete(deletedAt)
  if (days <= 0) return 'permanent deletion soon'
  if (days === 1) return '1 day'
  return `${days} days`
}

export async function softDeleteDocument(
  documentId: string,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase.rpc('soft_delete_document', {
    p_document_id: documentId,
  })
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

export async function restoreDocument(
  documentId: string,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase.rpc('restore_document', {
    p_document_id: documentId,
  })
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

export async function createDocumentWithTitle(
  title: string,
  ownerId: string,
): Promise<{ id: string | null; error?: string }> {
  const trimmed = title.trim() || 'Untitled document'
  const { data: rpcId, error: rpcErr } = await supabase.rpc('create_user_document', {
    p_title: trimmed,
  })

  if (!rpcErr && rpcId) {
    return { id: rpcId as string }
  }

  const { data, error } = await supabase
    .from('documents')
    .insert({ owner_id: ownerId, title: trimmed })
    .select('id')
    .single()

  if (error) return { id: null, error: error.message }
  return { id: data?.id ?? null }
}

export async function uploadDocumentDocx(
  userId: string,
  documentId: string,
  buffer: ArrayBuffer,
): Promise<{ ok: boolean; error?: string }> {
  const path = `${userId}/${documentId}.docx`
  const { error: upErr } = await supabase.storage
    .from('documents')
    .upload(path, buffer, {
      upsert: true,
      contentType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
  if (upErr) return { ok: false, error: upErr.message }

  const { error: touchErr } = await supabase.rpc('touch_document_storage', {
    p_document_id: documentId,
  })
  if (touchErr) return { ok: false, error: touchErr.message }
  return { ok: true }
}
