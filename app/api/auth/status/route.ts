import { NextResponse } from 'next/server'
import {
  APP_LOCKDOWN_CODE,
  APP_LOCKDOWN_MESSAGE,
  isAppLocked,
} from '@/lib/app-lockdown'

export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json(
    {
      locked: isAppLocked(),
      code: APP_LOCKDOWN_CODE,
      message: APP_LOCKDOWN_MESSAGE,
    },
    {
      headers: { 'Cache-Control': 'no-store' },
    }
  )
}
