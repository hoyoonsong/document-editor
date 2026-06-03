import type { Database } from '../types/database'

export type FeaturePermissions = Pick<
  Database['public']['Tables']['user_feature_permissions']['Row'],
  'ai_autofill_enabled' | 'ai_report_visible' | 'ai_agent_enabled'
>

export function canUseAiAgent(permissions: FeaturePermissions | null | undefined): boolean {
  return permissions?.ai_agent_enabled ?? true
}

export function canViewAiReport(permissions: FeaturePermissions | null | undefined): boolean {
  return permissions?.ai_report_visible ?? true
}

export function canUseAiAutofill(permissions: FeaturePermissions | null | undefined): boolean {
  return permissions?.ai_autofill_enabled ?? false
}
