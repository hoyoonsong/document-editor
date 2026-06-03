import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { loadEnv, type ConfigEnv } from 'vite'

/** Parse KEY=value lines from a dotenv file (no multiline / export support). */
function parseDotenvFile(filePath: string): Record<string, string> {
  if (!existsSync(filePath)) return {}
  const out: Record<string, string> = {}
  for (const line of readFileSync(filePath, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let val = trimmed.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    out[key] = val
  }
  return out
}

/**
 * Resolve OPENAI_API_KEY for the dev `/api/agent-chat` route.
 * Reads my-project/.env.local directly so we are not dependent on Vite's
 * loadEnv timing or envDir when the dev server starts.
 */
export function loadOpenAiKey(
  envDir: string,
  mode: ConfigEnv['mode'] = 'development',
): string | undefined {
  const fromLocal = parseDotenvFile(path.join(envDir, '.env.local'))
  const fromExample = parseDotenvFile(path.join(envDir, '.env'))
  const fromVite = loadEnv(mode, envDir, '')
  const key =
    fromLocal.OPENAI_API_KEY ??
    fromVite.OPENAI_API_KEY ??
    fromExample.OPENAI_API_KEY ??
    process.env.OPENAI_API_KEY
  const trimmed = key?.trim()
  return trimmed || undefined
}

export function assertOpenAiKeyForDev(
  envDir: string,
  mode?: ConfigEnv['mode'],
): void {
  const envPath = path.join(envDir, '.env.local')
  if (loadOpenAiKey(envDir, mode)) {
    console.log(`[agent-chat] OPENAI_API_KEY loaded from ${envPath}`)
    return
  }
  console.warn(
    `[agent-chat] OPENAI_API_KEY not found. Add it to ${envPath}, save the file (⌘S), then restart npm run dev.`,
  )
}
