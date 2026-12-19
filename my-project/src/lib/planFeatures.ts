export type PlanAccess = {
  tier?: string | null
  organizationId?: string | null
}

function schoolSeat(access: PlanAccess): boolean {
  return Boolean(access.organizationId)
}

/** Max, school seats, and Enterprise. */
export function canUseWritingStyleMemory(access: PlanAccess): boolean {
  if (schoolSeat(access)) return true
  return access.tier === 'max' || access.tier === 'enterprise'
}

/** Plus and above, plus school seats and Enterprise. */
export function canUseSourceCiter(access: PlanAccess): boolean {
  if (schoolSeat(access)) return true
  return (
    access.tier === 'plus' ||
    access.tier === 'premium' ||
    access.tier === 'max' ||
    access.tier === 'enterprise'
  )
}

/** Premium and above, plus school seats and Enterprise. */
export function canUseResearchBot(access: PlanAccess): boolean {
  if (schoolSeat(access)) return true
  return (
    access.tier === 'premium' ||
    access.tier === 'max' ||
    access.tier === 'enterprise'
  )
}
