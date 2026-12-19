/** Re-export shared detector logic used by the Vite `/api/detect-watermarks` proxy. */
export {
  countWords,
  detectProviderWatermarks,
  hashTextForWatermarkCache,
  interpretProviderPayload,
  type DetectWatermarksEnv,
  type DetectWatermarksResult,
  type WatermarkProviderId,
  type WatermarkProviderResult,
  type WatermarkProviderStatus,
} from '../supabase/functions/_shared/detectWatermarks.ts'
