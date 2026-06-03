import type { IncomingMessage } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { createClient } from '@supabase/supabase-js'
import { runAgentChatStream, type AgentChatRequestBody } from './server/agentChat'
import { checkAgentQuota, fetchAgentQuota } from './server/agentQuota'
import {
  fetchAutofillQuota,
  runAutofillCompletion,
  type AutofillRequestBody,
} from './server/autofill'
import { assertOpenAiKeyForDev, loadOpenAiKey } from './server/loadOpenAiKey'
import { assertGroqKeyForDev, loadGroqKey } from './server/loadGroqKey'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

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

function readJsonBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function autofillDevPlugin(): Plugin {
  return {
    name: 'autofill-dev-api',
    configureServer(server) {
      assertGroqKeyForDev(__dirname, server.config.mode)
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? ''
        if (!url.startsWith('/api/autofill')) return next()

        const setCors = () => {
          res.setHeader('Access-Control-Allow-Origin', '*')
          res.setHeader(
            'Access-Control-Allow-Headers',
            'authorization, content-type, apikey',
          )
        }

        if (req.method === 'OPTIONS') {
          setCors()
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
          res.statusCode = 204
          res.end()
          return
        }

        const groqKey = loadGroqKey(__dirname, server.config.mode)
        if (!groqKey) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              error:
                'GROQ_API_KEY not found. Add it to my-project/.env.local and restart dev.',
            }),
          )
          return
        }

        const env = loadEnv(server.config.mode, __dirname, '')
        const supabaseUrl = env.VITE_SUPABASE_URL
        const anonKey = env.VITE_SUPABASE_ANON_KEY
        if (!supabaseUrl || !anonKey) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Supabase env not configured' }))
          return
        }

        const authHeader = req.headers.authorization
        if (!authHeader?.startsWith('Bearer ')) {
          res.statusCode = 401
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Unauthorized' }))
          return
        }

        const userClient = createClient(supabaseUrl, anonKey, {
          global: { headers: { Authorization: authHeader } },
        })
        const {
          data: { user },
          error: userErr,
        } = await userClient.auth.getUser(authHeader.replace('Bearer ', ''))
        if (userErr || !user) {
          res.statusCode = 401
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Invalid session' }))
          return
        }

        setCors()
        res.setHeader('Content-Type', 'application/json')

        if (req.method === 'GET' && url.includes('quota=1')) {
          const quota = await fetchAutofillQuota(userClient, user.id)
          if (!quota) {
            res.statusCode = 500
            res.end(JSON.stringify({ error: 'quota check failed' }))
            return
          }
          res.end(JSON.stringify({ quota }))
          return
        }

        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end(JSON.stringify({ error: 'Method not allowed' }))
          return
        }

        try {
          const raw = await readJsonBody(req)
          const body = JSON.parse(raw) as AutofillRequestBody
          const modelId =
            env.GROQ_AUTOFILL_MODEL ??
            process.env.GROQ_AUTOFILL_MODEL ??
            'llama-3.3-70b-versatile'
          const result = await runAutofillCompletion(
            body,
            userClient,
            user.id,
            groqKey,
            modelId,
          )
          if (!result.ok) {
            res.statusCode = result.status
            res.end(
              JSON.stringify({
                error: result.error,
                quota: result.quota,
              }),
            )
            return
          }
          res.end(JSON.stringify(result.data))
        } catch (e) {
          res.statusCode = 500
          res.end(
            JSON.stringify({
              error: e instanceof Error ? e.message : 'Autofill failed',
            }),
          )
        }
      })
    },
  }
}

function agentChatDevPlugin(): Plugin {
  return {
    name: 'agent-chat-dev-api',
    configureServer(server) {
      assertOpenAiKeyForDev(__dirname, server.config.mode)
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? ''
        if (!url.startsWith('/api/agent-chat')) return next()
        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          res.setHeader('Access-Control-Allow-Origin', '*')
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
          res.setHeader(
            'Access-Control-Allow-Headers',
            'authorization, content-type, apikey',
          )
          res.end()
          return
        }

        const env = loadEnv(server.config.mode, __dirname, '')
        const supabaseUrl = env.VITE_SUPABASE_URL
        const anonKey = env.VITE_SUPABASE_ANON_KEY

        if (req.method === 'GET' && url.includes('quota=1')) {
          if (!supabaseUrl || !anonKey) {
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: 'Supabase env not configured' }))
            return
          }
          const authHeader = req.headers.authorization
          if (!authHeader?.startsWith('Bearer ')) {
            res.statusCode = 401
            res.end(JSON.stringify({ error: 'Unauthorized' }))
            return
          }
          const userClient = createClient(supabaseUrl, anonKey, {
            global: { headers: { Authorization: authHeader } },
          })
          const {
            data: { user },
            error: userErr,
          } = await userClient.auth.getUser(authHeader.replace('Bearer ', ''))
          if (userErr || !user) {
            res.statusCode = 401
            res.end(JSON.stringify({ error: 'Invalid session' }))
            return
          }
          const quota = await fetchAgentQuota(userClient, user.id)
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ quota }))
          return
        }

        if (req.method !== 'POST') return next()

        const apiKey = loadOpenAiKey(__dirname, server.config.mode)
        if (!apiKey) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              error:
                'OPENAI_API_KEY not found on disk. Open my-project/.env.local, save (⌘S), then restart npm run dev.',
            }),
          )
          return
        }

        if (!supabaseUrl || !anonKey) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Supabase env not configured' }))
          return
        }

        const authHeader = req.headers.authorization
        if (!authHeader?.startsWith('Bearer ')) {
          res.statusCode = 401
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Unauthorized' }))
          return
        }

        const userClient = createClient(supabaseUrl, anonKey, {
          global: { headers: { Authorization: authHeader } },
        })
        const {
          data: { user },
          error: userErr,
        } = await userClient.auth.getUser(authHeader.replace('Bearer ', ''))
        if (userErr || !user) {
          res.statusCode = 401
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Invalid session' }))
          return
        }

        try {
          const raw = await readJsonBody(req)
          const body = JSON.parse(raw) as AgentChatRequestBody

          if (!body.withoutTools) {
            const quotaCheck = await checkAgentQuota(userClient, user.id)
            if (!quotaCheck.ok) {
              res.statusCode = quotaCheck.status
              res.setHeader('Content-Type', 'application/json')
              res.end(
                JSON.stringify({
                  error: quotaCheck.error,
                  quota: quotaCheck.quota,
                }),
              )
              return
            }
          }

          const result = await runAgentChatStream(body, apiKey)
          const response = result.toUIMessageStreamResponse()
          res.statusCode = response.status
          response.headers.forEach((value, key) => {
            res.setHeader(key, value)
          })
          if (response.body) {
            const reader = response.body.getReader()
            const pump = async () => {
              const { done, value } = await reader.read()
              if (done) {
                res.end()
                return
              }
              res.write(Buffer.from(value))
              await pump()
            }
            await pump()
          } else {
            res.end()
          }
        } catch (e) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              error: e instanceof Error ? e.message : 'Agent chat failed',
            }),
          )
        }
      })
    },
  }
}

const editorRuntimeAliases = Object.fromEntries(
  [
    ...prosemirrorPeers,
    '@radix-ui/react-select',
    'clsx',
    'sonner',
  ].map((pkg) => [pkg, path.resolve(__dirname, 'node_modules', pkg)]),
)

// https://vite.dev/config/
export default defineConfig({
  envDir: __dirname,
  server: {
    port: 5175,
    strictPort: false,
  },
  plugins: [react(), agentChatDevPlugin(), autofillDevPlugin()],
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
      ...editorRuntimeAliases,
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
