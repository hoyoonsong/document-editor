import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { seoHtmlPlugin } from './vite.seoPlugin'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** Resolve deps for linked `file:../docx-editor-main` packages (Vite resolves from source paths). */
function resolveAppPackage(pkg: string): string {
  const direct = path.join(__dirname, 'node_modules', pkg)
  if (fs.existsSync(direct)) return direct
  const nested = path.join(
    __dirname,
    'node_modules/@eigenpal/docx-editor-agents/node_modules',
    pkg,
  )
  if (fs.existsSync(nested)) return nested
  return direct
}

const reactRoot = path.resolve(__dirname, 'node_modules/react')
const reactDomRoot = path.resolve(__dirname, 'node_modules/react-dom')

/** Peers of `file:../docx-editor-main/packages/react`; Vite resolves from that path, not my-project. */
const prosemirrorPeers = [
  'prosemirror-commands',
  'prosemirror-dropcursor',
  'prosemirror-history',
  'prosemirror-keymap',
  'prosemirror-model',
  'prosemirror-state',
  'prosemirror-tables',
  'prosemirror-transform',
  'prosemirror-view',
] as const

/** Peers of `file:../docx-editor-main/packages/agent-use` (Vite resolves from source paths, not my-project). */
const agentUseRuntimeDeps = [
  'docxtemplater',
  'jszip',
  'pizzip',
  'xml-js',
] as const

const editorRuntimeAliases = Object.fromEntries(
  [
    ...prosemirrorPeers,
    ...agentUseRuntimeDeps,
    '@radix-ui/react-select',
    'clsx',
    'sonner',
    'ai',
    '@ai-sdk/openai',
    '@ai-sdk/groq',
  ].map((pkg) => [pkg, resolveAppPackage(pkg)]),
)

// https://vite.dev/config/
export default defineConfig(async ({ command }) => {
  const devPlugins =
    command === 'serve'
      ? (await import('./vite.devPlugins')).devPlugins(__dirname)
      : []

  return {
    envDir: __dirname,
    server: {
      port: 5176,
      strictPort: false,
    },
    plugins: [react(), seoHtmlPlugin(), ...devPlugins],
    /**
     * Linked `file:../docx-editor-main/packages/react` can resolve a second React (monorepo / bun).
     * Radix then hits `useMemo` on null — force one copy from this app.
     */
    optimizeDeps: {
      exclude: ['@eigenpal/docx-js-editor'],
      include: [
        'react',
        'react-dom',
        'react/jsx-runtime',
        ...agentUseRuntimeDeps,
      ],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        ...editorRuntimeAliases,
        react: reactRoot,
        'react-dom': reactDomRoot,
        'react/jsx-runtime': path.join(reactRoot, 'jsx-runtime.js'),
        'react/jsx-dev-runtime': path.join(reactRoot, 'jsx-dev-runtime.js'),
        /** Deep path varies per tsup build; `k` = command registry with getCommands(). */
        'docx-editor-commands': path.resolve(
          __dirname,
          'node_modules/@eigenpal/docx-js-editor/dist/chunk-D72HUOBU.mjs',
        ),
      },
    },
  }
})
