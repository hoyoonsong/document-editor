/**
 * Ask the Padder browser extension for settings data (copy history, saved details).
 * Uses the content-bridge postMessage channel on the web app origin.
 */

const REQUEST = 'padder-settings:request'
const RESPONSE = 'padder-settings:response'
const BRIDGE_TIMEOUT_MS = 4000

export type ExtensionCopyEntry = {
  url: string
  title: string
  hostname: string
  copiedAt: number
  text: string
}

export type ExtensionSavedAnswer = {
  id?: string
  label?: string
  question?: string
  value?: string
  answer?: string
  source?: string
  hostname?: string
  documentId?: string
  updatedAt?: number
  slot?: string
}

export type ExtensionApplicantProfile = {
  version?: number
  slots?: Record<
    string,
    {
      value?: string
      label?: string
      source?: string
      derived?: boolean
      updatedAt?: number
    }
  >
  answers?: ExtensionSavedAnswer[]
}

function isExtensionMarked(): boolean {
  if (typeof document === 'undefined') return false
  return (
    document.documentElement?.getAttribute('data-jocument-ext') === '1' ||
    document.documentElement?.getAttribute('data-doc-editor-paste-source-ext') ===
      '1'
  )
}

function requestExtension<T = Record<string, unknown>>(
  action: string,
  payload: Record<string, unknown> = {},
): Promise<{ ok: boolean; error: string | null; result: T | null }> {
  if (typeof window === 'undefined') {
    return Promise.resolve({ ok: false, error: 'no window', result: null })
  }

  return new Promise((resolve) => {
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `settings-${Date.now()}-${Math.random().toString(36).slice(2)}`

    let settled = false
    const finish = (value: {
      ok: boolean
      error: string | null
      result: T | null
    }) => {
      if (settled) return
      settled = true
      window.clearTimeout(timeout)
      window.removeEventListener('message', onMessage)
      resolve(value)
    }

    const timeout = window.setTimeout(() => {
      finish({
        ok: false,
        error: isExtensionMarked()
          ? 'Extension did not respond'
          : 'Padder extension not detected — open this page with the extension installed',
        result: null,
      })
    }, BRIDGE_TIMEOUT_MS)

    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return
      const data = ev.data as Record<string, unknown> | null
      if (!data || data.type !== RESPONSE || data.id !== id) return
      finish({
        ok: data.ok === true,
        error: typeof data.error === 'string' ? data.error : null,
        result: (data.result as T) ?? null,
      })
    }

    window.addEventListener('message', onMessage)
    window.postMessage({ type: REQUEST, id, action, payload }, window.location.origin)
  })
}

export async function fetchCopyHistoryFromExtension(): Promise<{
  ok: boolean
  copies: ExtensionCopyEntry[]
  error: string | null
}> {
  const resp = await requestExtension<{
    ok?: boolean
    copies?: ExtensionCopyEntry[]
  }>('LIST_COPY_HISTORY')
  const copies = Array.isArray(resp.result?.copies) ? resp.result.copies : []
  return {
    ok: resp.ok,
    copies,
    error: resp.error,
  }
}

export async function clearCopyHistoryInExtension(): Promise<{
  ok: boolean
  error: string | null
}> {
  const resp = await requestExtension('CLEAR_COPY_HISTORY')
  return { ok: resp.ok, error: resp.error }
}

export async function fetchApplicantProfileFromExtension(): Promise<{
  ok: boolean
  profile: ExtensionApplicantProfile | null
  trackingEnabled: boolean
  documents: Array<{
    documentId?: string
    title?: string
    content?: string
    updatedAt?: number
  }>
  error: string | null
}> {
  const resp = await requestExtension<{
    ok?: boolean
    profile?: ExtensionApplicantProfile
    trackingEnabled?: boolean
    documents?: Array<{
      documentId?: string
      title?: string
      content?: string
      updatedAt?: number
    }>
  }>('GET_APPLICANT_PROFILE')
  return {
    ok: resp.ok,
    profile: resp.result?.profile ?? null,
    trackingEnabled: resp.result?.trackingEnabled !== false,
    documents: Array.isArray(resp.result?.documents) ? resp.result.documents : [],
    error: resp.error,
  }
}

export async function setAnswerTrackingInExtension(
  enabled: boolean,
): Promise<{ ok: boolean; error: string | null }> {
  const resp = await requestExtension('SET_ANSWER_TRACKING', { enabled })
  return { ok: resp.ok, error: resp.error }
}

export async function clearApplicantProfileInExtension(): Promise<{
  ok: boolean
  error: string | null
}> {
  const resp = await requestExtension('CLEAR_APPLICANT_PROFILE')
  return { ok: resp.ok, error: resp.error }
}

export async function forgetApplicantHistoryInExtension(args: {
  answerId?: string
  slotKey?: string
}): Promise<{ ok: boolean; error: string | null }> {
  const resp = await requestExtension('FORGET_APPLICANT_HISTORY', {
    answerId: args.answerId || '',
    slotKey: args.slotKey || '',
  })
  return { ok: resp.ok, error: resp.error }
}

export async function clearApplicantHistoryDayInExtension(args: {
  from: number
  to: number
}): Promise<{ ok: boolean; error: string | null }> {
  const resp = await requestExtension('CLEAR_APPLICANT_HISTORY', {
    from: args.from,
    to: args.to,
  })
  return { ok: resp.ok, error: resp.error }
}
