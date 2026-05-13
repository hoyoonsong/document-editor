import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const reactRoot = path.resolve(__dirname, 'node_modules/react')
const reactDomRoot = path.resolve(__dirname, 'node_modules/react-dom')

// https://vite.dev/config/
export default defineConfig({
  server: {
    port: 5175,
  },
  plugins: [react()],
  /**
   * Linked `file:../docx-editor-main/packages/react` can resolve a second React (monorepo / bun).
   * Radix then hits `useMemo` on null — force one copy from this app.
   */
  optimizeDeps: {
    exclude: ['@eigenpal/docx-js-editor'],
    include: ['react', 'react-dom', 'react/jsx-runtime'],
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      react: reactRoot,
      'react-dom': reactDomRoot,
      'react/jsx-runtime': path.join(reactRoot, 'jsx-runtime.js'),
      'react/jsx-dev-runtime': path.join(reactRoot, 'jsx-dev-runtime.js'),
      /** Deep path varies per tsup build; `k` = command registry with getCommands(). */
      'docx-editor-commands': path.resolve(
        __dirname,
        'node_modules/@eigenpal/docx-js-editor/dist/chunk-XZ47O2SD.mjs',
      ),
    },
  },
})
