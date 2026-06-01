const LS_KEY = 'paste-source-debug'

/** Dev logging for paste origin capture. Default ON in dev; set localStorage to '0' to silence. */
export function isPasteSourceDebug(): boolean {
  if (!import.meta.env.DEV) return false
  try {
    return localStorage.getItem(LS_KEY) !== '0'
  } catch {
    return true
  }
}

export function pasteSourceLog(
  step: string,
  data?: Record<string, unknown>,
): void {
  if (!isPasteSourceDebug()) return
  if (data && Object.keys(data).length > 0) {
    console.log(`[paste-source] ${step}`, data)
  } else {
    console.log(`[paste-source] ${step}`)
  }
}
