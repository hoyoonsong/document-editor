import { del, get, set } from 'idb-keyval'

const k = (userId: string, docId: string) => `cloud-doc-draft:v1:${userId}:${docId}`

type Row = {
  u8: Uint8Array
  localRevisionMs: number
  /** Last known `documents.storage_revision` when this draft was written (for multi-device). */
  storageRevision?: number
}

export type WriteCloudDraftOpts = {
  storageRevision?: number | null
}

/** Local-first draft (IndexedDB). Cleared after a successful server checkpoint. */
export async function writeCloudDraft(
  userId: string,
  docId: string,
  buffer: ArrayBuffer,
  opts?: WriteCloudDraftOpts,
): Promise<void> {
  const u8 = new Uint8Array(buffer.byteLength)
  u8.set(new Uint8Array(buffer))
  const rev = opts?.storageRevision
  await set(k(userId, docId), {
    u8,
    localRevisionMs: Date.now(),
    ...(typeof rev === 'number' ? { storageRevision: rev } : {}),
  } satisfies Row)
}

export async function readCloudDraft(
  userId: string,
  docId: string,
): Promise<{
  buffer: ArrayBuffer
  localRevisionMs: number
  storageRevision?: number
} | null> {
  const row = await get<Row>(k(userId, docId))
  if (!row?.u8?.length) return null
  const buffer = row.u8.buffer.slice(
    row.u8.byteOffset,
    row.u8.byteOffset + row.u8.byteLength,
  ) as ArrayBuffer
  return {
    buffer,
    localRevisionMs: row.localRevisionMs,
    ...(typeof row.storageRevision === 'number'
      ? { storageRevision: row.storageRevision }
      : {}),
  }
}

export async function clearCloudDraft(userId: string, docId: string): Promise<void> {
  await del(k(userId, docId))
}
