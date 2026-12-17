import type { Metadata } from 'next'
import Image from 'next/image'
import { redirect } from 'next/navigation'
import {
  APP_LOCKDOWN_CODE,
  APP_LOCKDOWN_MESSAGE,
  LOGIN_PATH,
  isAppLocked,
} from '@/lib/app-lockdown'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'App Locked - KbNL',
  robots: { index: false, follow: false },
}

export default function LockedPage() {
  if (!isAppLocked()) {
    redirect(LOGIN_PATH)
  }

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 16px',
        background: '#f8fafc',
        fontFamily: 'Arial, Helvetica, sans-serif',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 480,
          background: '#ffffff',
          borderRadius: 20,
          padding: '40px 32px',
          boxShadow: '0 20px 60px rgba(0, 0, 0, 0.08)',
          border: '1px solid rgba(0, 0, 0, 0.06)',
          textAlign: 'center',
        }}
      >
        <div
          style={{
            width: 72,
            height: 72,
            borderRadius: 16,
            background:
              'linear-gradient(135deg, rgba(0, 112, 243, 0.1) 0%, rgba(0, 112, 243, 0.05) 100%)',
            border: '1px solid rgba(0, 112, 243, 0.15)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 20px',
          }}
        >
          <Image
            src="/logo.png"
            alt="KbNL Logo"
            width={72}
            height={72}
            unoptimized
            style={{ width: '60%', height: '60%', objectFit: 'contain' }}
          />
        </div>

        <h1
          style={{
            fontSize: 24,
            fontWeight: 700,
            color: '#171717',
            margin: '0 0 8px',
            letterSpacing: '-0.5px',
          }}
        >
          App temporarily locked
        </h1>
        <p
          style={{
            fontSize: 12,
            color: '#888',
            margin: '0 0 24px',
            fontWeight: 500,
            letterSpacing: '0.5px',
            textTransform: 'uppercase',
          }}
        >
          KbNL Operations Management System
        </p>

        <div
          style={{
            padding: 16,
            borderRadius: 10,
            background: 'rgba(239, 68, 68, 0.08)',
            border: '1.5px solid rgba(239, 68, 68, 0.3)',
            color: '#dc2626',
            fontSize: 15,
            fontWeight: 500,
            lineHeight: 1.5,
            marginBottom: 16,
          }}
        >
          {APP_LOCKDOWN_MESSAGE}
        </div>

        <p
          style={{
            margin: '0 0 24px',
            fontSize: 12,
            color: '#64748b',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            letterSpacing: '0.5px',
          }}
        >
          Error code: {APP_LOCKDOWN_CODE}
        </p>

        <a
          href="/locked"
          style={{
            display: 'block',
            width: '100%',
            padding: 14,
            background: '#0070f3',
            color: '#ffffff',
            borderRadius: 10,
            fontSize: 16,
            fontWeight: 600,
            textDecoration: 'none',
            letterSpacing: '0.3px',
            boxSizing: 'border-box',
          }}
        >
          Reload
        </a>
      </div>
    </main>
  )
}
