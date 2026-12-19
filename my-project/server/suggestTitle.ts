import { createGroq } from '@ai-sdk/groq'
import { generateText } from 'ai'

const MAX_EXCERPT = 2500

export async function suggestTitleFromExcerpt(
  excerpt: string,
  groqApiKey: string,
): Promise<string | null> {
  const sample = excerpt.replace(/\s+/g, ' ').trim().slice(0, MAX_EXCERPT)
  if (sample.length < 40) return null

  const modelId = process.env.GROQ_AUTOFILL_MODEL ?? 'openai/gpt-oss-120b'
  const groq = createGroq({ apiKey: groqApiKey })

  try {
    const result = await generateText({
      model: groq(modelId),
      system: `You name documents. Given a writing excerpt, return ONLY a short, specific title (3–8 words).
No quotes, no punctuation at the end, no "Title:" prefix. Use title case when appropriate.`,
      prompt: `Excerpt:\n\n${sample}`,
      maxOutputTokens: 80,
      temperature: 0.4,
      providerOptions: {
        groq: {
          reasoningEffort: 'low',
          reasoningFormat: 'hidden',
        },
      },
    })
    const title = sanitizeSuggestedTitle(result.text)
    return title.length >= 3 ? title : null
  } catch (e) {
    console.warn('[suggest-title]', e instanceof Error ? e.message : e)
    return null
  }
}

function sanitizeSuggestedTitle(raw: string): string {
  let t = raw.trim().replace(/^["'`]+|["'`]+$/g, '')
  t = t.replace(/^title:\s*/i, '').trim()
  if (t.length > 80) {
    const cut = t.slice(0, 80)
    const sp = cut.lastIndexOf(' ')
    t = (sp > 20 ? cut.slice(0, sp) : cut).trim()
  }
  return t.replace(/\.docx$/i, '')
}
