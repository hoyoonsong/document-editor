import {
  canonicalJsonString,
  expandSyncedBodyJson,
  measureSyncPayload,
} from './documentBodySync'
import type { Json } from './types/database'

const PACKAGE_EXTRAS_KEY = '_packageExtras'

export type BlockPatchOp =
  | { op: 'set_content'; content: unknown[] }
  | { op: 'replace_block'; blockId: string; block: unknown }
  | { op: 'insert_after'; afterBlockId: string | null; block: unknown }
  | { op: 'delete_block'; blockId: string }
  | { op: 'set_final_section'; props: unknown }
  | { op: 'set_comments'; comments: unknown[] }
  | { op: 'set_package_extras'; extras: unknown }

export type BlockPatch = {
  v: 1
  ops: BlockPatchOp[]
}

type BodyRecord = Record<string, unknown>

function asBodyRecord(body: Json | Record<string, unknown> | null): BodyRecord | null {
  if (body == null || typeof body !== 'object' || Array.isArray(body)) return null
  return expandSyncedBodyJson(body as Record<string, unknown>)
}

function blockIndex(content: unknown[]): Map<string, { index: number; block: unknown }> {
  const m = new Map<string, { index: number; block: unknown }>()
  content.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object') return
    const b = raw as Record<string, unknown>
    const id =
      typeof b.blockId === 'string'
        ? b.blockId
        : b.type === 'paragraph' && typeof b.paraId === 'string'
          ? `blk_${b.paraId}`
          : `idx_${index}`
    m.set(id, { index, block: raw })
  })
  return m
}

function blocksEqual(a: unknown, b: unknown): boolean {
  return canonicalJsonString(a) === canonicalJsonString(b)
}

/** Incremental patch between two synced body records (checkpoint → delta). */
export function computeBlockPatch(
  fromBody: Json | Record<string, unknown> | null,
  toBody: Json | Record<string, unknown> | null,
): BlockPatch | null {
  const from = asBodyRecord(fromBody)
  const to = asBodyRecord(toBody)
  if (!from || !to) return null

  const ops: BlockPatchOp[] = []

  const fromContent = Array.isArray(from.content) ? from.content : []
  const toContent = Array.isArray(to.content) ? to.content : []

  if (!blocksEqual(fromContent, toContent)) {
    const fromMap = blockIndex(fromContent)
    const toMap = blockIndex(toContent)
    const perBlockOps: BlockPatchOp[] = []
    let replaceCount = 0

    for (const [blockId, { block: toBlock }] of toMap) {
      const prev = fromMap.get(blockId)
      if (!prev) continue
      if (!blocksEqual(prev.block, toBlock)) {
        perBlockOps.push({ op: 'replace_block', blockId, block: toBlock })
        replaceCount += 1
      }
    }

    const fromIds = new Set(fromMap.keys())
    const toIds = new Set(toMap.keys())
    const deleted = [...fromIds].filter((id) => !toIds.has(id))
    const inserted = [...toIds].filter((id) => !fromIds.has(id))

    const useWholeContent =
      perBlockOps.length + deleted.length + inserted.length >
        Math.max(3, Math.floor(toContent.length * 0.35)) ||
      (fromContent.length === 0 && toContent.length > 0)

    if (useWholeContent) {
      ops.push({ op: 'set_content', content: toContent })
    } else {
      for (const id of deleted) {
        perBlockOps.push({ op: 'delete_block', blockId: id })
      }
      let prevId: string | null = null
      for (const raw of toContent) {
        if (!raw || typeof raw !== 'object') continue
        const b = raw as Record<string, unknown>
        const id =
          typeof b.blockId === 'string'
            ? b.blockId
            : b.type === 'paragraph' && typeof b.paraId === 'string'
              ? `blk_${b.paraId}`
              : null
        if (id && inserted.includes(id)) {
          perBlockOps.push({ op: 'insert_after', afterBlockId: prevId, block: raw })
        }
        if (id) prevId = id
      }
      ops.push(...perBlockOps)
    }
  }

  if (!blocksEqual(from.finalSectionProperties, to.finalSectionProperties)) {
    ops.push({ op: 'set_final_section', props: to.finalSectionProperties ?? null })
  }

  const fromComments = Array.isArray(from.comments) ? from.comments : []
  const toComments = Array.isArray(to.comments) ? to.comments : []
  if (!blocksEqual(fromComments, toComments)) {
    ops.push({ op: 'set_comments', comments: toComments })
  }

  const fromExtras = from[PACKAGE_EXTRAS_KEY]
  const toExtras = to[PACKAGE_EXTRAS_KEY]
  if (!blocksEqual(fromExtras, toExtras)) {
    ops.push({ op: 'set_package_extras', extras: toExtras ?? null })
  }

  if (ops.length === 0) return null
  return { v: 1, ops }
}

export function applyBlockPatch(
  body: Json | Record<string, unknown> | null,
  patch: BlockPatch | null,
): Record<string, unknown> | null {
  const base = asBodyRecord(body)
  if (!base || !patch || patch.v !== 1 || !Array.isArray(patch.ops)) return base

  const next = structuredClone(base) as BodyRecord
  const content = Array.isArray(next.content) ? [...next.content] : []

  for (const op of patch.ops) {
    switch (op.op) {
      case 'set_content':
        next.content = [...op.content]
        break
      case 'set_final_section':
        next.finalSectionProperties = op.props as BodyRecord['finalSectionProperties']
        break
      case 'set_comments':
        next.comments = [...op.comments]
        break
      case 'set_package_extras':
        if (op.extras == null) delete next[PACKAGE_EXTRAS_KEY]
        else next[PACKAGE_EXTRAS_KEY] = op.extras
        break
      case 'replace_block': {
        const idx = content.findIndex((b) => {
          if (!b || typeof b !== 'object') return false
          const r = b as Record<string, unknown>
          return r.blockId === op.blockId
        })
        if (idx >= 0) content[idx] = op.block
        break
      }
      case 'delete_block': {
        const idx = content.findIndex((b) => {
          if (!b || typeof b !== 'object') return false
          return (b as Record<string, unknown>).blockId === op.blockId
        })
        if (idx >= 0) content.splice(idx, 1)
        break
      }
      case 'insert_after': {
        let idx = -1
        if (op.afterBlockId) {
          idx = content.findIndex((b) => {
            if (!b || typeof b !== 'object') return false
            return (b as Record<string, unknown>).blockId === op.afterBlockId
          })
        }
        content.splice(idx + 1, 0, op.block)
        break
      }
      default:
        break
    }
  }

  next.content = content
  return expandSyncedBodyJson(next)
}

/** Apply an ordered chain of deltas onto a checkpoint body. */
export function applyRevisionChain(
  checkpointBody: Json | Record<string, unknown> | null,
  deltas: { patch: BlockPatch }[],
): Record<string, unknown> | null {
  let body: Record<string, unknown> | null = asBodyRecord(checkpointBody)
  for (const d of deltas) {
    body = applyBlockPatch(body, d.patch)
  }
  return body
}

export function patchByteSize(patch: BlockPatch | null): number {
  if (!patch) return 0
  return new TextEncoder().encode(JSON.stringify(patch)).length
}

export function revisionBodyByteSize(body: Record<string, unknown> | null): number {
  return measureSyncPayload(body).bytes
}
