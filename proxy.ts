import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import {
  APP_LOCKDOWN_CODE,
  APP_LOCKDOWN_MESSAGE,
  LOCK_PAGE_PATH,
  isAppLocked,
  isLockdownExemptPath,
} from '@/lib/app-lockdown'

export function proxy(request: NextRequest) {
  if (!isAppLocked()) {
    return NextResponse.next()
  }

  const { pathname } = request.nextUrl

  if (isLockdownExemptPath(pathname)) {
    return NextResponse.next()
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return NextResponse.json(
      { error: APP_LOCKDOWN_MESSAGE, code: APP_LOCKDOWN_CODE },
      {
        status: 503,
        headers: { 'Cache-Control': 'no-store' },
      }
    )
  }

  const response = NextResponse.redirect(new URL(LOCK_PAGE_PATH, request.url), 307)
  response.headers.set('Cache-Control', 'no-store')
  return response
}

// Run on every page and API request, except Next.js internals and files with an extension.
export const config = {
  matcher: ['/((?!_next|.*\\..*).*)'],
}
