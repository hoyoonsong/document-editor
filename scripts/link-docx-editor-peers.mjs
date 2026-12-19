/**
 * `@eigenpal/docx-js-editor` is installed from `docx-editor-main/packages/react`.
 * TypeScript resolves that package's imports from the editor directory, not from
 * `my-project/node_modules`. Fresh clones and Vercel do not install the editor
 * monorepo, so peer types like `prosemirror-view` go missing and `tsc` fails.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const appModules = path.join(root, 'my-project/node_modules')
const editorModules = path.join(root, 'docx-editor-main/node_modules')

const peers = [
  'prosemirror-commands',
  'prosemirror-dropcursor',
  'prosemirror-history',
  'prosemirror-keymap',
  'prosemirror-model',
  'prosemirror-state',
  'prosemirror-tables',
  'prosemirror-transform',
  'prosemirror-view',
  'react',
  'react-dom',
  '@radix-ui/react-select',
  'clsx',
  'sonner',
  'docxtemplater',
  'jszip',
  'pizzip',
  'xml-js',
]

fs.mkdirSync(editorModules, { recursive: true })

for (const name of peers) {
  const from = path.join(appModules, name)
  const to = path.join(editorModules, name)
  if (!fs.existsSync(from)) {
    console.error(`[install] Missing editor peer in my-project/node_modules: ${name}`)
    process.exit(1)
  }
  fs.mkdirSync(path.dirname(to), { recursive: true })
  if (fs.existsSync(to)) continue
  fs.symlinkSync(from, to, 'junction')
}
