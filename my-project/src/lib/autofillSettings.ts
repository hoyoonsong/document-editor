import { supabase } from './supabaseClient'

const MAX_SAMPLE_CHARS = 12000
const MAX_MANUAL_SAMPLES = 10
const MAX_PROMPT_CHARS = 2000

export type StyleSampleOption = {
  id: string
  source: 'manual' | 'document' | 'google_drive'
  title: string | null
  excerpt_text: string
  document_id: string | null
  created_at: string
}

export type DocumentAiContext = {
  prompt: string
  styleSampleId: string | null
}

export async function listStyleSampleOptions(
  userId: string,
): Promise<StyleSampleOption[]> {
  const { data, error } = await supabase
    .from('writing_style_samples')
    .select('id, source, title, excerpt_text, document_id, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })

  if (error) {
    console.warn('listStyleSampleOptions:', error.message)
    return []
  }
  return (data ?? []) as StyleSampleOption[]
}

export async function loadDocumentAiContext(
  documentId: string,
): Promise<DocumentAiContext> {
  const { data, error } = await supabase
    .from('documents')
    .select('autofill_context_prompt, autofill_style_sample_id')
    .eq('id', documentId)
    .maybeSingle()
  if (error) {
    console.warn('loadDocumentAiContext:', error.message)
    return { prompt: '', styleSampleId: null }
  }
  return {
    prompt: data?.autofill_context_prompt ?? '',
    styleSampleId: data?.autofill_style_sample_id ?? null,
  }
}

export async function saveDocumentAutofillPrompt(
  documentId: string,
  prompt: string,
): Promise<{ ok: boolean; error?: string }> {
  const value = prompt.trim().slice(0, MAX_PROMPT_CHARS) || null
  const { error } = await supabase
    .from('documents')
    .update({ autofill_context_prompt: value })
    .eq('id', documentId)
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

export async function saveDocumentStyleSampleId(
  documentId: string,
  sampleId: string | null,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase
    .from('documents')
    .update({ autofill_style_sample_id: sampleId })
    .eq('id', documentId)
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

export async function addManualStyleSample(args: {
  userId: string
  title: string
  excerptText: string
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const excerpt = args.excerptText.trim().slice(0, MAX_SAMPLE_CHARS)
  if (!excerpt) return { ok: false, error: 'Sample text is required.' }

  const { count, error: countErr } = await supabase
    .from('writing_style_samples')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', args.userId)
    .eq('source', 'manual')

  if (countErr) return { ok: false, error: countErr.message }
  if ((count ?? 0) >= MAX_MANUAL_SAMPLES) {
    return { ok: false, error: `Maximum ${MAX_MANUAL_SAMPLES} pasted samples.` }
  }

  const { data, error } = await supabase
    .from('writing_style_samples')
    .insert({
      user_id: args.userId,
      source: 'manual',
      drive_file_id: null,
      title: args.title.trim() || 'Writing sample',
      excerpt_text: excerpt,
      total_chars: excerpt.length,
    })
    .select('id')
    .single()

  if (error) return { ok: false, error: error.message }
  return { ok: true, id: data.id }
}

export async function upsertDocumentStyleSample(args: {
  userId: string
  documentId: string
  title: string
  excerptText: string
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const excerpt = args.excerptText.trim().slice(0, MAX_SAMPLE_CHARS)
  if (!excerpt) return { ok: false, error: 'Document has no text to save.' }

  const { data: existing } = await supabase
    .from('writing_style_samples')
    .select('id')
    .eq('user_id', args.userId)
    .eq('source', 'document')
    .eq('document_id', args.documentId)
    .maybeSingle()

  if (existing?.id) {
    const { error } = await supabase
      .from('writing_style_samples')
      .update({
        title: args.title.trim() || 'This document',
        excerpt_text: excerpt,
        total_chars: excerpt.length,
      })
      .eq('id', existing.id)
    if (error) return { ok: false, error: error.message }
    return { ok: true, id: existing.id }
  }

  const { data, error } = await supabase
    .from('writing_style_samples')
    .insert({
      user_id: args.userId,
      source: 'document',
      document_id: args.documentId,
      drive_file_id: null,
      title: args.title.trim() || 'This document',
      excerpt_text: excerpt,
      total_chars: excerpt.length,
    })
    .select('id')
    .single()

  if (error) return { ok: false, error: error.message }
  return { ok: true, id: data.id }
}

export async function deleteStyleSample(
  id: string,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase
    .from('writing_style_samples')
    .delete()
    .eq('id', id)
  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

/** @deprecated Use loadDocumentAiContext — profile default prompts are no longer used. */
export async function loadDefaultAutofillPrompt(): Promise<string | null> {
  return null
}

/** @deprecated Per-document prompts only. */
export async function saveDefaultAutofillPrompt(): Promise<{ ok: boolean }> {
  return { ok: true }
}

/** @deprecated Use loadDocumentAiContext */
export async function loadDocumentAutofillPrompt(
  documentId: string,
): Promise<string | null> {
  const ctx = await loadDocumentAiContext(documentId)
  return ctx.prompt
}

export type ManualStyleSample = StyleSampleOption
export type DocumentStyleSample = StyleSampleOption

export async function listManualStyleSamples(
  userId: string,
): Promise<StyleSampleOption[]> {
  const all = await listStyleSampleOptions(userId)
  return all.filter((s) => s.source === 'manual')
}

export async function listDocumentStyleSamples(
  userId: string,
): Promise<StyleSampleOption[]> {
  const all = await listStyleSampleOptions(userId)
  return all.filter((s) => s.source === 'document')
}
