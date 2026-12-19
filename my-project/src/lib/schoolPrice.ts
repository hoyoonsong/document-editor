/** Public school seat price. Stripe checkout uses STRIPE_SCHOOL_PRICE_ID. */
export const SCHOOL_PRICE_USD = 1.99

export function schoolYearlyTotal(studentCount: number): number {
  const seats = Math.max(0, Math.floor(studentCount))
  return Math.round(seats * SCHOOL_PRICE_USD * 100) / 100
}

export function formatSchoolUsd(amount: number): string {
  return amount.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
  })
}
