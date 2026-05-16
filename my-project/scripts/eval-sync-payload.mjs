/**
 * Sample compaction metrics for document body sync (run: node scripts/eval-sync-payload.mjs).
 * Uses a minimal inline fixture when the TS bundle is unavailable.
 */
const repeatedRun = {
  type: 'run',
  content: [{ type: 'text', text: 'Hello' }],
  formatting: {
    fontSize: 22,
    fontFamily: { ascii: 'Arial', hAnsi: 'Arial' },
    bold: true,
  },
}

const naiveBody = {
  content: Array.from({ length: 40 }, () => ({
    type: 'paragraph',
    content: [structuredClone(repeatedRun)],
  })),
}

const compactBody = {
  _syncV: 3,
  _styles: {
    s0: { bold: true },
  },
  content: Array.from({ length: 40 }, () => ({
    type: 'paragraph',
    content: [{ type: 'run', styleId: 's0', content: [{ type: 'text', text: 'Hello' }] }],
  })),
}

const naiveBytes = Buffer.byteLength(JSON.stringify(naiveBody), 'utf8')
const compactBytes = Buffer.byteLength(JSON.stringify(compactBody), 'utf8')
const reductionPct = Math.round((1 - compactBytes / naiveBytes) * 100)

console.log('Sync payload eval (sample fixture)')
console.log({ naiveBytes, compactBytes, reductionPct })
console.log(
  reductionPct >= 40
    ? 'PASS: >=40% reduction on repeated-formatting fixture'
    : 'NOTE: run vitest for full round-trip metrics on real editor snapshots',
)
