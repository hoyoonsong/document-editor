import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { loadEnv, type ConfigEnv } from 'vite'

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

export function loadGroqKey(
  envDir: string,
  mode: ConfigEnv['mode'] = 'development',
): string | undefined {
  const fromLocal = parseDotenvFile(path.join(envDir, '.env.local'))
  const fromExample = parseDotenvFile(path.join(envDir, '.env'))
  const fromVite = loadEnv(mode, envDir, '')
  const key =
    fromLocal.GROQ_API_KEY ??
    fromVite.GROQ_API_KEY ??
    fromExample.GROQ_API_KEY ??
    process.env.GROQ_API_KEY
  const trimmed = key?.trim()
  return trimmed || undefined
}

export function loadGroqAutofillModel(
  envDir: string,
  mode: ConfigEnv['mode'] = 'development',
): string {
  const fromLocal = parseDotenvFile(path.join(envDir, '.env.local'))
  const fromVite = loadEnv(mode, envDir, '')
  return (
    fromLocal.GROQ_AUTOFILL_MODEL ??
    fromVite.GROQ_AUTOFILL_MODEL ??
    process.env.GROQ_AUTOFILL_MODEL ??
    'llama-3.3-70b-versatile'
  )
}

export function assertGroqKeyForDev(
  envDir: string,
  mode?: ConfigEnv['mode'],
): void {
  const envPath = path.join(envDir, '.env.local')
  if (loadGroqKey(envDir, mode)) {
    console.log(`[autofill] GROQ_API_KEY loaded from ${envPath}`)
    return
  }
  console.warn(
    `[autofill] GROQ_API_KEY not found. Add it to ${envPath}, save the file (⌘S), then restart npm run dev.`,
  )
}
