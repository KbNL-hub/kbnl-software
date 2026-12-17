'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Session } from '@supabase/supabase-js'
import PWAInstallPrompt from '@/components/PWAInstallPrompt';
import NotificationPermissionPrompt from '@/components/NotificationPermissionPrompt';
import ErrorBoundary from '@/components/ErrorBoundary';
import { supabase } from '@/lib/supabase';
import { usePushNotifications } from '@/app/hooks/usePushNotifications';

// Kept in sync with LOCK_CHECK_INTERVAL_MS in lib/app-lockdown.ts.
// This client component cannot import that server-only module.
const LOCK_CHECK_INTERVAL_MS = 300_000;

export default function AuthenticatedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const { reSubscribe } = usePushNotifications();

  useEffect(() => {
    let cancelled = false

    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return
      if (data.session) {
        setSession(data.session)
      }
      setLoading(false)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setSession(session)
        if (event === 'SIGNED_OUT') {
          router.push('/login')
        }
      }
    )

    return () => {
      cancelled = true
      subscription?.unsubscribe()
    }
  }, [router]);

  const userId = session?.user?.id

  useEffect(() => {
    if (userId) {
      reSubscribe()
    }
  }, [userId, reSubscribe]);

  useEffect(() => {
    if (!loading && !session) {
      router.push('/login');
    }
  }, [session, loading, router]);

  useEffect(() => {
    function handleVisibilityChange() {
      if (!document.hidden && session) {
        supabase.auth.getSession().then(({ data }) => {
          if (!data.session) {
            router.push('/login')
          }
        })
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [session, router]);

  useEffect(() => {
    let cancelled = false;
    let redirected = false;

    async function checkLockStatus() {
      try {
        const res = await fetch(`/api/auth/status?t=${Date.now()}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data: { locked?: boolean } = await res.json();
        if (!cancelled && !redirected && data.locked === true) {
          redirected = true;
          router.replace('/locked');
        }
      } catch {
        // Best effort check. The request gate still blocks new navigations.
      }
    }

    function handleLockCheckVisibility() {
      if (!document.hidden) {
        void checkLockStatus();
      }
    }

    void checkLockStatus();
    const intervalId = window.setInterval(checkLockStatus, LOCK_CHECK_INTERVAL_MS);
    document.addEventListener('visibilitychange', handleLockCheckVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleLockCheckVisibility);
    };
  }, [router]);

  if (loading) 
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', flexDirection: 'column' }}>
        <div style={{ width: 32, height: 32, borderRadius: "50%", border: "3px solid #f0f0f0", borderTop: "3px solid #0070f3", animation: "spin 1s linear infinite" }} />
        <p>Loading...</p>
      </div>
    );

  if (!session) return null;

  return (
    <>
      <PWAInstallPrompt />
      <NotificationPermissionPrompt />
      <ErrorBoundary label="Dashboard">
        {children}
      </ErrorBoundary>
    </>
  );
}