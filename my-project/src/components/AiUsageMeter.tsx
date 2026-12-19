import type { AiQuota } from '../lib/aiUsageLimits'

type Props = {
  autofillQuota: AiQuota | null
  agentQuota: AiQuota | null
  showAutofill: boolean
  limitedMode?: boolean
}

export function AiUsageMeter({
  autofillQuota,
  agentQuota,
  showAutofill,
  limitedMode,
}: Props) {
  if (limitedMode) {
    return (
      <span className="doc-ai-usage-meter" title="Basic assistant mode (no tools)">
        Basic mode
      </span>
    )
  }

  const parts: string[] = []
  if (showAutofill && autofillQuota) {
    parts.push(`Auto complete ${autofillQuota.used}/${autofillQuota.limit}`)
  }
  if (agentQuota) {
    parts.push(`Agent ${agentQuota.used}/${agentQuota.limit}`)
  }
  if (parts.length === 0) return null

  return (
    <span className="doc-ai-usage-meter" title="Monthly AI usage (resets each calendar month)">
      {parts.join(' · ')}
    </span>
  )
}
