export type ProfileRole = 'user' | 'admin' | 'superadmin'

export function isPlatformAdmin(role: ProfileRole | string | null | undefined): boolean {
  return role === 'admin' || role === 'superadmin'
}

export function isSuperadmin(role: ProfileRole | string | null | undefined): boolean {
  return role === 'superadmin'
}
