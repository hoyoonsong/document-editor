/**
 * my-project depends on `@eigenpal/docx-js-editor` via
 * `file:../docx-editor-main/packages/react`. Vercel (and fresh clones) fail
 * silently or with TS2307 if this directory was never committed.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const marker = path.join(root, 'docx-editor-main/packages/react/package.json')

if (!fs.existsSync(marker)) {
  console.error(`
[install] Missing local editor checkout:
  ${marker}

my-project/package.json uses "file:../docx-editor-main/packages/react".
Add and push the docx-editor-main directory in this repo (same layout as local),
or switch to a published / git dependency for @eigenpal/docx-js-editor.
`)
  process.exit(1)
}
