import { createGroq } from '@ai-sdk/groq'
import { generateText } from 'ai'

const MAX_CONTEXT = 3500

export type FormTabContext = {
  documentTitle?: string
  heading?: string
  intro?: string
  questions?: string[]
  hostname?: string
  path?: string
  fallback?: string
}

export function formTabPrompt(context: FormTabContext): string {
  const questions = Array.isArray(context.questions)
    ? context.questions.map((q) => String(q || '').trim()).filter(Boolean).slice(0, 12)
    : []
  return [
    `Site: ${String(context.hostname || '').slice(0, 120)}`,
    `Path: ${String(context.path || '').slice(0, 200)}`,
    `Browser title: ${String(context.documentTitle || '').slice(0, 200)}`,
    `Page heading: ${String(context.heading || '').slice(0, 200)}`,
    `Page text:\n${String(context.intro || '').slice(0, 1800)}`,
    questions.length ? `Questions:\n${questions.map((q) => `- ${q.slice(0, 240)}`).join('\n')}` : '',
    context.fallback ? `Current guess: ${String(context.fallback).slice(0, 120)}` : '',
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_CONTEXT)
}

export function sanitizeFormTabTitle(raw: string): string {
  let t = raw.replace(/\s+/g, ' ').trim()
  t = t.replace(/^["'`]+|["'`]+$/g, '')
  t = t.replace(/^(title|tab|name):\s*/i, '').trim()
  t = t.replace(/[.]+$/, '').trim()
  if (t.length > 80) {
    const cut = t.slice(0, 80)
    const sp = cut.lastIndexOf(' ')
    t = (sp > 20 ? cut.slice(0, sp) : cut).trim()
  }
  if (t.length < 2 || /^\d+$/.test(t)) return ''
  if (/^(div|span|textarea|page|untitled|form)$/i.test(t)) return ''
  return t
}

export async function suggestFormTabName(
  context: FormTabContext,
  groqApiKey: string,
): Promise<string | null> {
  const prompt = formTabPrompt(context || {})
  if (prompt.replace(/\s+/g, '').length < 8) return null

  const modelId = process.env.GROQ_FORM_TAB_MODEL ?? 'openai/gpt-oss-20b'
  const groq = createGroq({ apiKey: groqApiKey })

  try {
    const result = await generateText({
      model: groq(modelId),
      system: `You name a saved copy of one web form page.
Return ONLY a short name, 2 to 8 words.
Name the form, event, organization, or school this page belongs to.
If the heading is a generic section, include what distinguishes this page, such as the school, company, or event.
Do not use a URL, a numeric id, a field tag, or the website name by itself.
No quotes, no trailing punctuation.`,
      prompt,
      maxOutputTokens: 256,
      temperature: 0.2,
    })
    const title = sanitizeFormTabTitle(result.text || '')
    return title || null
  } catch (e) {
    console.warn('[suggest-form-tab]', e instanceof Error ? e.message : e)
    return null
  }
}
