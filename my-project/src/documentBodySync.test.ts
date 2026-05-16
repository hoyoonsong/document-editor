import { describe, expect, it } from 'vitest'
import { createEmptyDocument } from '@eigenpal/docx-js-editor'
import {
  snapshotDocumentBodyJson,
  expandSyncedBodyJson,
  documentFromSyncedBodyJson,
  hashSyncedBodyJson,
  compareSyncCompaction,
  measureSyncPayload,
  canonicalJsonString,
  syncBodiesEqual,
} from './documentBodySync'

function makeFormattedDoc() {
  const doc = createEmptyDocument()
  const para = doc.package.document.content[0]
  if (para?.type !== 'paragraph' || !para.content?.[0]) return doc
  para.paraId = 'PARA1'
  const run = para.content[0]
  if (run.type !== 'run') return doc
  run.formatting = {
    bold: true,
    fontSize: 22,
    fontFamily: { ascii: 'Arial', hAnsi: 'Arial' },
  }
  const para2 = {
    type: 'paragraph' as const,
    paraId: 'PARA2',
    content: [
      {
        type: 'run' as const,
        content: [{ type: 'text' as const, text: 'Second' }],
        formatting: {
          bold: true,
          fontSize: 22,
          fontFamily: { ascii: 'Arial', hAnsi: 'Arial' },
        },
      },
    ],
  }
  doc.package.document.content.push(para2)
  return doc
}

describe('documentBodySync v3 compaction', () => {
  it('assigns stable blockId from paraId when present', () => {
    const doc = createEmptyDocument()
    const p = doc.package.document.content[0]
    if (p?.type === 'paragraph') {
      ;(p as { paraId?: string }).paraId = 'TESTPARA1'
    }
    const snap1 = snapshotDocumentBodyJson(doc)!
    const snap2 = snapshotDocumentBodyJson(doc)!
    const block1 = (snap1.content as unknown[])[0] as { blockId?: string }
    const block2 = (snap2.content as unknown[])[0] as { blockId?: string }
    expect(block1.blockId).toBe('blk_TESTPARA1')
    expect(block2.blockId).toBe('blk_TESTPARA1')
  })

  it('snapshots with _syncV 3 and style table', () => {
    const doc = makeFormattedDoc()
    const snap = snapshotDocumentBodyJson(doc)
    expect(snap).not.toBeNull()
    expect(snap!._syncV).toBe(3)
    expect(snap!._styles).toBeTruthy()
    const styles = snap!._styles as Record<string, unknown>
    expect(Object.keys(styles).length).toBeGreaterThan(0)
  })

  it('round-trips expand -> documentFromSyncedBodyJson', () => {
    const doc = makeFormattedDoc()
    const snap = snapshotDocumentBodyJson(doc)!
    const loaded = documentFromSyncedBodyJson(snap as never)
    expect(loaded).not.toBeNull()
    const p0 = loaded!.package.document.content[0]
    expect(p0?.type).toBe('paragraph')
    if (p0?.type === 'paragraph') {
      const run = p0.content?.[0]
      expect(run?.type).toBe('run')
      if (run?.type === 'run') {
        expect(run.formatting?.bold).toBe(true)
      }
    }
  })

  it('reduces payload when many paragraphs share formatting', () => {
    const doc = createEmptyDocument()
    const sharedFmt = {
      bold: true,
      fontSize: 22,
      fontFamily: { ascii: 'Arial', hAnsi: 'Arial' },
    }
    doc.package.document.content = Array.from({ length: 50 }, (_, i) => ({
      type: 'paragraph' as const,
      paraId: `LINE${i}`,
      content: [
        {
          type: 'run' as const,
          content: [{ type: 'text' as const, text: `Line ${i}` }],
          formatting: { ...sharedFmt },
        },
      ],
    }))
    const snap = snapshotDocumentBodyJson(doc)!
    const naive = JSON.parse(JSON.stringify(doc.package.document)) as Record<
      string,
      unknown
    >
    const { reductionPct } = compareSyncCompaction(naive, snap)
    expect(reductionPct).toBeGreaterThan(5)
    const metrics = measureSyncPayload(snap)
    expect(metrics.syncVersion).toBe(3)
    expect(metrics.styleCount).toBeGreaterThan(0)
  })

  it('stable canonical JSON for hashing', async () => {
    const doc = makeFormattedDoc()
    const a = snapshotDocumentBodyJson(doc)!
    const b = snapshotDocumentBodyJson(doc)!
    expect(canonicalJsonString(a)).toBe(canonicalJsonString(b))
    const ha = await hashSyncedBodyJson(a as never)
    const hb = await hashSyncedBodyJson(b as never)
    expect(ha).toBe(hb)
  })

  it('loads legacy v2-shaped body without _syncV 3', () => {
    const doc = createEmptyDocument()
    const legacy = JSON.parse(
      JSON.stringify(doc.package.document),
    ) as Record<string, unknown>
    legacy._syncV = 2
    delete legacy.sections
    const loaded = documentFromSyncedBodyJson(legacy as never)
    expect(loaded).not.toBeNull()
  })

  it('expand restores formatting from styleId', () => {
    const snap = {
      _syncV: 3,
      _styles: { s0: { bold: true } },
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'run', styleId: 's0', content: [{ type: 'text', text: 'Hi' }] }],
        },
      ],
    }
    const expanded = expandSyncedBodyJson(snap)
    const run = (expanded.content as unknown[])[0] as {
      content?: { formatting?: { bold?: boolean } }[]
    }
    expect(run.content?.[0]?.formatting?.bold).toBe(true)
  })

  it('syncBodiesEqual detects identical snapshots', () => {
    const doc = makeFormattedDoc()
    const a = snapshotDocumentBodyJson(doc)!
    const b = snapshotDocumentBodyJson(doc)!
    expect(syncBodiesEqual(a, b)).toBe(true)
  })
})
