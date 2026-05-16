/**
 * `docx-editor-main/.gitignore` used to ignore every `dist/`, so `packages/react/dist`
 * was never on GitHub. `file:` installs then have no `dist/index.d.ts` → TS2307.
 *
 * The monorepo uses `workspace:` deps and bun.lock — plain `npm install` there fails.
 * When dist is missing we use `npx bun@1.2.5` (no global Bun) to install + build
 * only `@eigenpal/docx-core` and `@eigenpal/docx-js-editor`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const editorRoot = path.join(root, 'docx-editor-main')
const distTypes = path.join(editorRoot, 'packages/react/dist/index.d.ts')
const bun = ['npx', '-y', 'bun@1.2.5']

if (fs.existsSync(distTypes)) {
  process.exit(0)
}

console.log('[install] docx-editor-main/packages/react/dist missing — building editor packages…')

function run(cmd, args, cwd) {
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  if (res.status !== 0) {
    process.exit(res.status ?? 1)
  }
}

if (!fs.existsSync(path.join(editorRoot, 'package.json'))) {
  console.error('[install] docx-editor-main not found')
  process.exit(1)
}

const coreNm = path.join(editorRoot, 'node_modules', '@eigenpal', 'docx-core')
if (!fs.existsSync(coreNm)) {
  run(bun[0], [...bun.slice(1), 'install'], editorRoot)
}

run(bun[0], [...bun.slice(1), 'run', '--filter', '@eigenpal/docx-core', 'build'], editorRoot)
run(bun[0], [...bun.slice(1), 'run', '--filter', '@eigenpal/docx-js-editor', 'build'], editorRoot)

if (!fs.existsSync(distTypes)) {
  console.error('[install] Build finished but dist still missing:', distTypes)
  process.exit(1)
}

console.log('[install] docx-editor-main react package built OK')
