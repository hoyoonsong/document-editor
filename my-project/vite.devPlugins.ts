import type { IncomingMessage } from 'node:http'
import { loadEnv, type Plugin } from 'vite'
import { createClient } from '@supabase/supabase-js'
import { runAgentChatStream, type AgentChatRequestBody } from './server/agentChat'
import { checkAgentQuota, fetchAgentQuota } from './server/agentQuota'
import {
  fetchAutofillQuota,
  runAutofillCompletion,
  type AutofillRequestBody,
} from './server/autofill'
import { assertOpenAiKeyForDev, loadOpenAiKey } from './server/loadOpenAiKey'
import {
  assertGroqKeyForDev,
  loadGroqAutofillModel,
  loadGroqKey,
} from './server/loadGroqKey'
import { suggestTitleFromExcerpt } from './server/suggestTitle'
import { suggestFormTabName, type FormTabContext } from './server/suggestFormTab'
import {
  judgeSaveObservations,
  matchFormAnswers,
  refineFormAnswer,
  type JudgeSaveInput,
  type MatchFormAnswersInput,
} from './server/matchFormAnswers'
import { detectProviderWatermarks } from './server/detectWatermarks'

function readJsonBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function autofillDevPlugin(projectRoot: string): Plugin {
  return {
    name: 'autofill-dev-api',
    configureServer(server) {
      assertGroqKeyForDev(projectRoot, server.config.mode)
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

        const groqKey = loadGroqKey(projectRoot, server.config.mode)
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

        const env = loadEnv(server.config.mode, projectRoot, '')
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
          const modelId = loadGroqAutofillModel(projectRoot, server.config.mode)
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

function suggestTitleDevPlugin(projectRoot: string): Plugin {
  return {
    name: 'suggest-title-dev-api',
    configureServer(server) {
      assertGroqKeyForDev(projectRoot, server.config.mode)
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? ''
        if (!url.startsWith('/api/suggest-title')) return next()

        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          res.setHeader('Access-Control-Allow-Origin', '*')
          res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
          res.setHeader(
            'Access-Control-Allow-Headers',
            'authorization, content-type, apikey',
          )
          res.end()
          return
        }

        if (req.method !== 'POST') return next()

        const groqKey = loadGroqKey(projectRoot, server.config.mode)
        if (!groqKey) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'GROQ_API_KEY not configured' }))
          return
        }

        try {
          const raw = await readJsonBody(req)
          const body = JSON.parse(raw) as { excerpt?: string }
          const title = await suggestTitleFromExcerpt(body.excerpt ?? '', groqKey)
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ title }))
        } catch (e) {
          res.statusCode = 500
          res.end(
            JSON.stringify({
              error: e instanceof Error ? e.message : 'Suggest title failed',
            }),
          )
        }
      })
    },
  }
}

function suggestFormTabDevPlugin(projectRoot: string): Plugin {
  return {
    name: 'suggest-form-tab-dev-api',
    configureServer(server) {
      assertGroqKeyForDev(projectRoot, server.config.mode)
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? ''
        if (!url.startsWith('/api/suggest-form-tab')) return next()

        if (req.method === 'OPTIONS') {
          res.statusCode = 204
          res.setHeader('Access-Control-Allow-Origin', '*')
          res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
          res.setHeader(
            'Access-Control-Allow-Headers',
            'authorization, content-type, apikey',
          )
          res.end()
          return
        }

        if (req.method !== 'POST') return next()

        const groqKey = loadGroqKey(projectRoot, server.config.mode)
        if (!groqKey) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'GROQ_API_KEY not configured' }))
          return
        }

        try {
          const raw = await readJsonBody(req)
          const body = JSON.parse(raw) as { context?: FormTabContext }
          const title = await suggestFormTabName(body.context ?? {}, groqKey)
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Access-Control-Allow-Origin', '*')
          res.end(JSON.stringify({ title }))
        } catch (e) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(
            JSON.stringify({
              error: e instanceof Error ? e.message : 'Form tab name failed',
            }),
          )
        }
      })
    },
  }
}

function matchFormAnswersDevPlugin(projectRoot: string): Plugin {
  return {
    name: 'match-form-answers-dev-api',
    configureServer(server) {
      assertGroqKeyForDev(projectRoot, server.config.mode)
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? ''
        if (!url.startsWith('/api/match-form-answers')) return next()

        const setCors = () => {
          res.setHeader('Access-Control-Allow-Origin', '*')
          res.setHeader(
            'Access-Control-Allow-Headers',
            'authorization, content-type, apikey',
          )
        }

        if (req.method === 'OPTIONS') {
          setCors()
          res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
          res.statusCode = 204
          res.end()
          return
        }

        if (req.method !== 'POST') return next()

        const groqKey = loadGroqKey(projectRoot, server.config.mode)
        if (!groqKey) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'GROQ_API_KEY not configured' }))
          return
        }

        const env = loadEnv(server.config.mode, projectRoot, '')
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
        try {
          const raw = await readJsonBody(req)
          const body = JSON.parse(raw) as MatchFormAnswersInput &
            JudgeSaveInput & {
              mode?: string
              question?: string
              previousQuestion?: string
              answer?: string
            }
          if (body.mode === 'refine') {
            const text = await refineFormAnswer(body, groqKey)
            res.end(JSON.stringify({ text }))
            return
          }
          if (body.mode === 'judge-save') {
            const decisions = await judgeSaveObservations(body, groqKey)
            res.end(JSON.stringify({ decisions }))
            return
          }
          const matches = await matchFormAnswers(body, groqKey)
          res.end(JSON.stringify({ matches }))
        } catch (e) {
          res.statusCode = 500
          res.end(
            JSON.stringify({
              error: e instanceof Error ? e.message : 'Answer match failed',
            }),
          )
        }
      })
    },
  }
}

function agentChatDevPlugin(projectRoot: string): Plugin {
  return {
    name: 'agent-chat-dev-api',
    configureServer(server) {
      assertOpenAiKeyForDev(projectRoot, server.config.mode)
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

        const env = loadEnv(server.config.mode, projectRoot, '')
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

        const apiKey = loadOpenAiKey(projectRoot, server.config.mode)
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

          const result = await runAgentChatStream(body, apiKey, userClient)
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

function detectWatermarksDevPlugin(projectRoot: string): Plugin {
  return {
    name: 'detect-watermarks-dev-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? ''
        if (!url.startsWith('/api/detect-watermarks')) return next()

        const setCors = () => {
          res.setHeader('Access-Control-Allow-Origin', '*')
          res.setHeader(
            'Access-Control-Allow-Headers',
            'authorization, content-type, apikey',
          )
        }

        if (req.method === 'OPTIONS') {
          setCors()
          res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
          res.statusCode = 204
          res.end()
          return
        }

        if (req.method !== 'POST') return next()

        setCors()
        res.setHeader('Content-Type', 'application/json')

        const env = loadEnv(server.config.mode, projectRoot, '')
        const supabaseUrl = env.VITE_SUPABASE_URL
        const anonKey = env.VITE_SUPABASE_ANON_KEY
        if (!supabaseUrl || !anonKey) {
          res.statusCode = 500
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
        } = await userClient.auth.getUser(authHeader.slice('Bearer '.length))
        if (userErr || !user) {
          res.statusCode = 401
          res.end(JSON.stringify({ error: 'Invalid session' }))
          return
        }

        try {
          const raw = await readJsonBody(req)
          const body = JSON.parse(raw) as { text?: string; documentId?: string }
          if (typeof body.text !== 'string') {
            res.statusCode = 400
            res.end(JSON.stringify({ error: 'text required' }))
            return
          }

          if (body.documentId && typeof body.documentId === 'string') {
            const { data: docRow, error: docErr } = await userClient
              .from('documents')
              .select('id')
              .eq('id', body.documentId)
              .maybeSingle()
            if (docErr || !docRow) {
              res.statusCode = 404
              res.end(JSON.stringify({ error: 'Document not found' }))
              return
            }
          }

          const result = await detectProviderWatermarks(body.text, {
            anthropicKey:
              env.ANTHROPIC_WATERMARK_DETECT_KEY ??
              process.env.ANTHROPIC_WATERMARK_DETECT_KEY,
            anthropicUrl:
              env.ANTHROPIC_WATERMARK_DETECT_URL ??
              process.env.ANTHROPIC_WATERMARK_DETECT_URL,
            openaiKey:
              env.OPENAI_WATERMARK_DETECT_KEY ??
              process.env.OPENAI_WATERMARK_DETECT_KEY,
            openaiUrl:
              env.OPENAI_WATERMARK_DETECT_URL ??
              process.env.OPENAI_WATERMARK_DETECT_URL,
          })
          res.end(JSON.stringify(result))
        } catch (e) {
          res.statusCode = 500
          res.end(
            JSON.stringify({
              error:
                e instanceof Error ? e.message : 'Watermark detection failed',
            }),
          )
        }
      })
    },
  }
}

export function devPlugins(projectRoot: string): Plugin[] {
  return [
    agentChatDevPlugin(projectRoot),
    autofillDevPlugin(projectRoot),
    suggestTitleDevPlugin(projectRoot),
    suggestFormTabDevPlugin(projectRoot),
    matchFormAnswersDevPlugin(projectRoot),
    detectWatermarksDevPlugin(projectRoot),
  ]
}
