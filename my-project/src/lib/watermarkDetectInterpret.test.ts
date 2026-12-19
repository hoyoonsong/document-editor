import { describe, expect, it } from 'vitest'
import { interpretProviderPayload } from '../../supabase/functions/_shared/detectWatermarks'

describe('interpretProviderPayload', () => {
  it('reads boolean detected', () => {
    expect(interpretProviderPayload({ detected: true, confidence: 0.9 })).toEqual(
      {
        status: 'detected',
        confidence: 0.9,
        detail: undefined,
      },
    )
    expect(interpretProviderPayload({ is_watermarked: false })).toMatchObject({
      status: 'not_detected',
    })
  })

  it('uses confidence threshold when no boolean', () => {
    expect(interpretProviderPayload({ probability: 0.72 })).toMatchObject({
      status: 'detected',
      confidence: 0.72,
    })
    expect(interpretProviderPayload({ score: 0.2 })).toMatchObject({
      status: 'not_detected',
      confidence: 0.2,
    })
  })

  it('handles status strings', () => {
    expect(interpretProviderPayload({ status: 'watermarked' })).toMatchObject({
      status: 'detected',
    })
  })
})
