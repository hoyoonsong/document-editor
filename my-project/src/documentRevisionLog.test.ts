import { describe, expect, it } from 'vitest'
import { createEmptyDocument } from '@eigenpal/docx-js-editor'
import {
  snapshotDocumentBodyJson,
  documentFromSyncedBodyJson,
  plainTextFromDocBodyJson,
} from './documentBodySync'
import type { Json } from './types/database'
import {
  applyBlockPatch,
  applyRevisionChain,
  computeBlockPatch,
} from './documentRevisionLog'

describe('documentRevisionLog', () => {
  it('returns null when bodies are equal', () => {
    const snap = snapshotDocumentBodyJson(createEmptyDocument())!
    expect(computeBlockPatch(snap, snap)).toBeNull()
  })

  it('round-trips a text edit via block patch', () => {
    const from = snapshotDocumentBodyJson(createEmptyDocument())!
    const doc = createEmptyDocument()
    doc.package.document.content.push({
      type: 'paragraph',
      paraId: 'PARA2',
      content: [
        {
          type: 'run',
          content: [{ type: 'text', text: 'Hello revision log' }],
        },
      ],
    })
    const to = snapshotDocumentBodyJson(doc)!
    const patch = computeBlockPatch(from, to)
    expect(patch).not.toBeNull()
    const applied = applyBlockPatch(from, patch)
    expect(plainTextFromDocBodyJson(applied as never)).toContain(
      'Hello revision log',
    )
    const loaded = documentFromSyncedBodyJson(applied as never)
    expect(loaded).not.toBeNull()
  })

  it('applies a chain of deltas onto a checkpoint', () => {
    const doc = createEmptyDocument()
    const base = snapshotDocumentBodyJson(doc)!
    const d1 = structuredClone(doc)
    const p1 = d1.package.document.content[0]
    if (p1?.type === 'paragraph' && p1.content?.[0]?.type === 'run') {
      const run = p1.content[0]
      if (run.type === 'run' && run.content?.[0]?.type === 'text') {
        run.content[0].text = 'A'
      }
    }
    const snap1 = snapshotDocumentBodyJson(d1)!
    const patch1 = computeBlockPatch(base, snap1)!

    const d2 = structuredClone(d1)
    const p2 = d2.package.document.content[0]
    if (p2?.type === 'paragraph' && p2.content?.[0]?.type === 'run') {
      const run = p2.content[0]
      if (run.type === 'run' && run.content?.[0]?.type === 'text') {
        run.content[0].text = 'AB'
      }
    }
    const snap2 = snapshotDocumentBodyJson(d2)!
    const patch2 = computeBlockPatch(snap1, snap2)!

    const merged = applyRevisionChain(base, [
      { patch: patch1 },
      { patch: patch2 },
    ])
    expect(
      documentFromSyncedBodyJson(merged as unknown as Json)?.package.document,
    ).toBeTruthy()
  })
})
