import 'server-only'

export const APP_LOCKDOWN_CODE = 'PLAN_EGRESS_LIMIT'
export const APP_LOCKDOWN_MESSAGE =
  'You have exceeded max egress for this plan. Contact admin to upgrade your app.'
export const LOCK_PAGE_PATH = '/locked'
export const LOGIN_PATH = '/login'
export const LOCK_CHECK_INTERVAL_MS = 300_000

// Paths that stay reachable while APP_LOCKDOWN is true:
// - the lock screen itself
// - the public status endpoint for open tabs
// - scheduled notifications (cron secret) and push subscription upkeep (bearer auth)
const LOCKDOWN_EXEMPT_PATHS = new Set([
  LOCK_PAGE_PATH,
  '/api/auth/status',
  '/api/cron/notifications',
  '/api/push/subscribe',
  '/api/push/unsubscribe',
  '/api/push/cleanup',
])

const TRUTHY_VALUES = new Set(['true', '1', 'yes', 'on'])

export function isAppLocked(): boolean {
  const raw = process.env.APP_LOCKDOWN
  if (!raw) return false
  return TRUTHY_VALUES.has(raw.trim().toLowerCase())
}

export function isLockdownExemptPath(pathname: string): boolean {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/')
      ? pathname.slice(0, -1)
      : pathname
  return LOCKDOWN_EXEMPT_PATHS.has(normalized)
}
