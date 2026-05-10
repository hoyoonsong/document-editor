import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  /** Patched package via patch-package; prebundled deps cache ignores those edits unless excluded. */
  optimizeDeps: {
    /** Must stay excluded: prebundle ignores patch-package edits (see chunk-FZNJWWSM). */
    exclude: ['@eigenpal/docx-js-editor'],
  },
  resolve: {
    alias: {
      /** Package exports block deep imports; alias for docx-js-editor command bundle (lists). */
      'docx-editor-commands': path.resolve(
        __dirname,
        'node_modules/@eigenpal/docx-js-editor/dist/chunk-FZNJWWSM.mjs',
      ),
    },
  },
})
