# 0003. App lockdown switch for plan egress limits

**Date**: 2026-12-17
**Status**: Done

## Summary

Adds one server environment variable, `APP_LOCKDOWN`, that locks the app when the plan egress limit is exceeded. When it is true, every page except `/locked` redirects to a lock screen with the message and error code, app APIs return HTTP 503 with the same code, and tabs that are already open redirect to the lock screen. Scheduled notifications and push subscription routes keep running. The switch makes no database changes, does not revoke sessions at lock time, and is reversed by setting the variable back to false and redeploying.

## Context

The app runs on Vercel with Next.js 16. Supabase auth runs in the browser, and sessions are stored in browser storage. There is no request gate today, so the only protection on dashboards is a check in the browser layout. The app is also an installed web app (PWA) with a service worker that caches HTML and API responses. The owner can exceed the plan egress limit (the data the app sends and receives) and needs to stop users from using the app until the plan is upgraded, without deleting data or deactivating accounts.

The current login page can stop new sign ins, but it cannot stop users who are already signed in or API routes called directly. Disabling accounts or pausing Supabase would stop usage, but account changes are destructive and a Supabase pause would also stop the scheduled notifications that must keep running.

> ⚠️ Premise note: This gate stops normal app use, not a determined direct Supabase call. A user with valid credentials and the public Supabase key can still query Supabase outside the app. A hard stop would need a Supabase pause or a database level gate, and a pause would stop the notifications you want to keep running. This spec is scoped to the app gate.

## Requirements

**User stories**:
- As the app owner, I want one environment variable to lock the app when plan egress is exceeded, so users cannot use the app until I upgrade, without deleting data or deactivating accounts.
- As an end user, I want a clear message and error code when I try to use the app, so I know to contact the admin.
- As the app owner, I want scheduled notifications to keep running while users are locked out, so operations are not cut off.
- As a developer, I want the gate and its allowlist in one server module, so the request gate and the API guard cannot drift.

**Acceptance criteria** (the contract, each criterion is IDed and independently checkable):
- **AC-1**: `APP_LOCKDOWN` is read on the server only. It is true when its trimmed, lowercase value is `true`, `1`, `yes`, or `on`. It is false when it is unset, empty, `false`, `0`, `no`, `off`, or any other value. No `NEXT_PUBLIC_` copy of the flag is added.
- **AC-2**: When `APP_LOCKDOWN` is true, every page request except `/locked` and static files returns HTTP 307 to `/locked` with `Cache-Control: no-store`. This covers `/`, `/login`, every role dashboard, `/auth/callback`, and `/auth/set-password`.
- **AC-3**: `/locked` is a server rendered page that reads the flag on each request. While the flag is true, it shows the exact message "You have exceeded max egress for this plan. Contact admin to upgrade your app.", the error code `PLAN_EGRESS_LIMIT`, and a Reload button that requests `/locked` again. While the flag is false, `/locked` returns HTTP 307 to `/login`. The page is not indexed.
- **AC-4**: When `APP_LOCKDOWN` is true, every `/api/*` request returns HTTP 503 with JSON `{ "error": "You have exceeded max egress for this plan. Contact admin to upgrade your app.", "code": "PLAN_EGRESS_LIMIT" }` and `Cache-Control: no-store`, except `/api/auth/status`, `/api/cron/notifications`, `/api/push/subscribe`, `/api/push/unsubscribe`, and `/api/push/cleanup`. `/api/push/send` and `/api/push/debug` are blocked with the same 503 response.
- **AC-5**: `GET /api/auth/status` is public and returns HTTP 200 JSON `{ locked, code, message }` with `Cache-Control: no-store`. It makes no Supabase or database call. `locked` is the current flag value, `code` is `PLAN_EGRESS_LIMIT`, and `message` is the exact message.
- **AC-6**: A tab with a signed in dashboard checks `/api/auth/status` on mount, when the tab becomes visible, and every 5 minutes, with a changing query value that defeats caches. When `locked` is true, it redirects to `/locked` without calling `supabase.auth.signOut()`. It clears the timer and listener on unmount.
- **AC-7**: `requireAuth` rejects with HTTP 503 and the same JSON error and code when `APP_LOCKDOWN` is true, except when the request path is one of the push routes allowed by AC-4. The cron route does not use `requireAuth` and keeps its own secret check.
- **AC-8**: While `APP_LOCKDOWN` is true, the scheduled notification path keeps working: a POST to `/api/cron/notifications` with the correct cron secret is handled as today, and `/api/push/subscribe`, `/api/push/unsubscribe`, and `/api/push/cleanup` keep their current behavior and auth. `/api/push/send` and `/api/push/debug` return 503.
- **AC-9**: Locking makes no schema change, no row update, no migration, and no Supabase sign out or token revocation. Existing sessions stay in browser storage. No new package is added.
- **AC-10**: The service worker does not cache `/api/auth/status` or `/locked`. Requests to those paths go to the network, so a lock or unlock is seen on the next request.
- **AC-11**: `project_state.md` lists `APP_LOCKDOWN`, its true values, the Vercel redeploy step, the local restart step, and the notification exceptions. Local `.env.local` has `APP_LOCKDOWN=false`.
- **AC-12**: The login page behavior is unchanged. After `APP_LOCKDOWN` is false and deployed, `/locked` returns HTTP 307 to `/login`, and the login page's existing all device sign out runs.

## Options considered

### Option 1: Gate only in the login page

Read the flag in the login page, disable the form, and show the message there. Existing sessions, dashboards, and APIs would keep working.

**Pros**:
- Smallest code change, one client page.
- No new server route or request gate.

**Cons**:
- Existing sessions and APIs keep consuming egress.
- A user can still navigate to a dashboard URL.
- The check is in the browser, so it is easy to bypass.
- Does not cover tabs that are already open.

### Option 2: Next.js proxy gate plus API guard, with notifications kept open

Add a root `proxy.ts` that reads the flag on each request and sends pages to `/locked` and APIs to HTTP 503, with a short allowlist for the status endpoint, cron, and the push subscription routes. Add a second guard in `requireAuth` and a status check in the dashboards layout. Keep the flag as one server environment variable.

**Pros**:
- Covers pages, APIs, and open tabs in one place.
- No database change, no session revocation at lock time, fully reversible.
- Keeps scheduled notifications and push subscription routes running.
- The lock screen gives the exact message and code.
- The flag remains a single server environment variable with no new package.

**Cons**:
- Vercel applies an environment variable change only on the next deployment.
- The gate is identity blind, so there is no admin bypass.
- A user with valid Supabase credentials can still call Supabase directly.
- Adds four small files and a service worker change.

### Option 3: Pause the Supabase project

Use the Supabase dashboard to pause the project when egress is exceeded, and restore it after the plan is upgraded.

**Pros**:
- Strongest stop on data access and egress.
- No app code and no redeploy.
- Reversible in the Supabase dashboard.

**Cons**:
- Stops scheduled notifications and push sends, which conflicts with the requirement to keep notifications running.
- Stops invites, password resets, and every other Supabase feature.
- Not an environment variable in the app, so the app cannot show the message on a working lock page.
- The stop is platform level with no app level message or error code.

### Option 4: Instant runtime toggle via Vercel Edge Config or a database flag

Read the lock state from Vercel Edge Config or a settings table so the switch takes effect without a deployment.

**Pros**:
- No redeploy to toggle.
- Can be changed from a dashboard or an admin route.

**Cons**:
- Adds a new dependency or a database table and migration.
- Adds an admin surface and more failure modes.
- The user chose the simpler environment variable plus redeploy path.
- More moving parts than the problem needs.

## Decision

**Chosen option**: Option 2: Next.js proxy gate plus API guard, with notifications kept open.

One server environment variable, `APP_LOCKDOWN`, gates all pages and app APIs through Next.js `proxy.ts`, with a lock screen at `/locked`, a public status endpoint for open tabs, and a guard in `requireAuth`. The cron route and the three push subscription routes stay open; `/api/push/send` and `/api/push/debug` stay blocked. The error code is `PLAN_EGRESS_LIMIT` and the exact message is shown on the lock screen and in API responses.

## Rationale

The app is a single Vercel deployment with client side Supabase auth and no request gate. The login page alone cannot stop existing sessions or API routes, so Option 1 would not stop egress. Pausing Supabase would stop egress, but it also stops the scheduled notifications and push subscription work that must keep running, so Option 3 is too broad. Option 4 would remove the redeploy wait, but it adds a new dependency or a database table and an admin surface for a switch that is needed rarely. Option 2 covers every request path with the existing Next.js server, keeps the flag in one server variable, and keeps the notification pipeline open.

The lock screen is a separate page so the login page's all device sign out does not run while the app is locked. The cost is honest: the gate is identity blind, and a user with valid Supabase credentials can still call Supabase directly. This is acceptable because the goal is to stop normal app use and reduce egress, not to serve as a database security boundary.

## Feature design

**Data model sketch**:

No database model. The only state is the server environment variable `APP_LOCKDOWN` and the existing Supabase session in browser storage. No table, column, migration, or seed is needed.

**State transitions**:
- `unlocked`: `APP_LOCKDOWN` is false or unset. All pages and APIs work as today.
- `locked`: `APP_LOCKDOWN` is true. All pages except `/locked` redirect to `/locked`; all APIs except the allowlist return HTTP 503. Existing sessions stay in browser storage.
- A deploy with `APP_LOCKDOWN=true` moves from unlocked to locked. A deploy with `APP_LOCKDOWN=false` moves from locked to unlocked.
- After unlock, `/locked` returns HTTP 307 to `/login`. The login page signs the user out on all devices (existing behavior), and the user signs in again.
- No automatic transition and no database state.

**API surface**:

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/api/auth/status` | GET | none | `{ locked, code, message }` | public | none while the route is reachable |
| `/api/cron/notifications` | POST | `type` and payload fields; `Authorization: Bearer <CRON_SECRET>` | existing JSON | cron secret | existing 401, 400, 500 |
| `/api/push/subscribe` | POST | `endpoint`, `keys`, `role`, `oldEndpoint` | `{ success, id }` | optional bearer | existing 400, 500 |
| `/api/push/unsubscribe` | DELETE | `endpoint` | `{ success }` | bearer | existing 400, 403, 503 |
| `/api/push/cleanup` | POST | none | `{ cleaned, remaining }` | bearer | existing 503 |
| `/api/push/send` | POST | `title`, `body`, target | existing JSON | bearer | 503 `PLAN_EGRESS_LIMIT` while locked |
| `/api/push/debug` | GET, POST | `userId` or `subscriptionId` | existing JSON | bearer | 503 `PLAN_EGRESS_LIMIT` while locked |
| all other `/api/*` | any | any | `{ error, code }` | none reached | 503 `PLAN_EGRESS_LIMIT` while locked |
| `/locked` | GET | none | lock screen HTML or redirect | public | 307 to `/login` while unlocked |
| all other pages | GET | none | 307 to `/locked` | public | while locked |

The allowed API paths are defined once in `lib/app-lockdown.ts` and used by both `proxy.ts` and `requireAuth`.

**Value sourcing**:

| Action | Value produced or displayed | Source |
|---|---|---|
| Lock check | locked boolean | `process.env.APP_LOCKDOWN` through `isAppLocked()` |
| Lock screen, API 503 | message | `APP_LOCKDOWN_MESSAGE` constant in `lib/app-lockdown.ts` |
| Lock screen, API 503 | error code | `APP_LOCKDOWN_CODE` constant, `PLAN_EGRESS_LIMIT` |
| Page redirect | target path | `LOCK_PAGE_PATH` constant, `/locked` |
| Request gate and API guard | allowed paths | `isLockdownExemptPath(pathname)` in `lib/app-lockdown.ts` |
| Status endpoint | `{ locked, code, message }` | the three values above |
| Open tab check | poll interval | `LOCK_CHECK_INTERVAL_MS` constant, 300000 |
| Open tab check | cache buster | `Date.now()` in the dashboard layout |
| Unlock redirect | target path | `LOGIN_PATH` constant, `/login` |
| API 503 | HTTP status | fixed 503, set by the request gate and `ApiError` |
| Reload button | request path | `/locked` |

No database values are involved.

**Key invariants**:
- The flag is server only. No client component imports `lib/app-lockdown.ts`; the dashboards layout uses `/api/auth/status`.
- A missing or unrecognized value means unlocked. The gate never fails closed.
- The request gate runs before route handlers. While locked, no blocked page or route handler runs.
- The request gate and `requireAuth` use the same `isLockdownExemptPath` helper. The allowlist cannot drift.
- The status endpoint makes no Supabase or database call.
- No sign out call runs during the lock redirect. Existing sessions stay.
- No database write, no account deactivation, no token revocation at lock time.
- `/locked` and `/api/auth/status` are never cached by the service worker or the browser. The page is dynamic.
- `/api/push/send` and `/api/push/debug` are not in the allowlist.
- The login page's mount `signOut()` is unchanged.
- No `NEXT_PUBLIC_APP_LOCKDOWN` or similar variable exists.
- `APP_LOCKDOWN` is read on each request, not cached at module load.

**Security model**:
- Global gate, no role or user exception. Admin and SuperAdmin are blocked like everyone else. No bypass.
- Public routes while locked: `/locked` and `/api/auth/status`. The static assets needed by the page and the app shell stay reachable.
- Allowed APIs while locked: `/api/cron/notifications` (cron secret), `/api/push/subscribe` (optional bearer), `/api/push/unsubscribe` (bearer), and `/api/push/cleanup` (bearer). No other API.
- The lock screen and status endpoint reveal only the lock state, the message, and the code. No user data, no secrets.
- The request gate is identity blind because Supabase stores the session in browser storage, not in a cookie. Per user exceptions are not possible without a new cookie identity layer.
- Limit: a user with valid Supabase credentials and the public anon key can call Supabase directly. The app gate does not stop that. A hard stop needs a Supabase level action, and a project pause would stop notifications.
- No new secrets. `APP_LOCKDOWN` is not sensitive but stays server side.
- The lock page is `noindex`.
- No compliance scope applies. The feature touches no personal or regulated data.

**Configuration required**:
- `APP_LOCKDOWN`: `true`, `1`, `yes`, or `on` locks the app. `false`, `0`, `no`, `off`, unset, or any other value unlocks it. Case and surrounding spaces are ignored.
- Read on the server at request time. On Vercel, set it in Production, Preview, or Development as needed, then redeploy. Local development: edit `.env.local` and restart the dev server.
- No new secret. No `.env` change in production beyond this variable.

**Critical test scenarios**:
- Happy path: with `APP_LOCKDOWN=true`, `GET /login`, `/`, and `/admin` return 307 to `/locked`; `/locked` returns 200 with the exact message, `PLAN_EGRESS_LIMIT`, and Reload; `GET /api/manage-users` returns 503 JSON with the same code and message. Verifies **AC-1**, **AC-2**, **AC-3**, **AC-4**.
- Notification path: with `APP_LOCKDOWN=true`, `POST /api/cron/notifications` with the cron secret returns the existing response and sends push; `POST /api/push/subscribe`, `DELETE /api/push/unsubscribe`, and `POST /api/push/cleanup` keep working; `/api/push/send` and `/api/push/debug` return 503. Verifies **AC-4**, **AC-8**.
- Open tab: sign in, open a dashboard, deploy with `APP_LOCKDOWN=true`, focus the tab, then wait 5 minutes. The tab redirects to `/locked`, no `supabase.auth.signOut()` call happens, and the session stays in localStorage. Verifies **AC-6**, **AC-9**.
- Static assets: `/logo.png`, `/manifest.json`, `/sw.js`, `/favicon.ico`, and a `/_next/static/...` file return 200 while locked. Verifies **AC-2**.
- Unlock: set `APP_LOCKDOWN=false`, redeploy or restart, and press Reload on `/locked`. `/locked` returns 307 to `/login`, the login page's all device sign out runs, and a fresh sign in reaches the role dashboard. Verifies **AC-3**, **AC-12**.
- Missing flag: unset `APP_LOCKDOWN` and restart. Normal login works and `/api/auth/status` returns `locked:false`. Verifies **AC-1**, **AC-5**.
- Defense in depth: call `requireAuth` with `APP_LOCKDOWN=true` for a normal route and for `/api/push/cleanup`. The normal route throws 503 with the code; the push route proceeds. Verifies **AC-7**.
- Status failure: if `/api/auth/status` fails, the tab does not redirect and retries on the next focus or interval; new page navigations are still blocked by the request gate. Verifies **AC-2**, **AC-6**.
- Cache freshness: after a lock, a status fetch with a cache buster returns `locked:true` even if an earlier unlocked response was cached; `/locked` is not served from the service worker cache. Verifies **AC-10**.

## Build plan

The plan uses end to end slices. Slice 1 is the thinnest usable thread: one flag, one page redirect, and the lock screen. Each later slice thickens the gate without changing the first slice.

1. Add `lib/app-lockdown.ts` as a server only module. It exports `isAppLocked()`, `APP_LOCKDOWN_CODE` (`PLAN_EGRESS_LIMIT`), `APP_LOCKDOWN_MESSAGE`, `LOCK_PAGE_PATH` (`/locked`), `LOGIN_PATH` (`/login`), `LOCK_CHECK_INTERVAL_MS` (300000), and `isLockdownExemptPath(pathname)` covering the page and API allowlist. Use `import 'server-only'`. Read the variable on each call, not at module load. Satisfies **AC-1**, **AC-5**, **AC-7**.
2. Add `app/locked/page.tsx` as a dynamic server component with `noindex` metadata. It checks `isAppLocked()`; when false, `redirect('/login')`; when true, render the KbNL lock screen with the exact message, `PLAN_EGRESS_LIMIT`, and a Reload link to `/locked`. Satisfies **AC-3**, **AC-12**.
3. Add root `proxy.ts` using the Next.js 16 proxy convention (the Node.js runtime default) with a matcher that excludes `_next` and paths with a file extension. When locked, allow `/locked`, `/api/auth/status`, `/api/cron/notifications`, `/api/push/subscribe`, `/api/push/unsubscribe`, and `/api/push/cleanup`. Redirect other page requests to `/locked` with HTTP 307 and `Cache-Control: no-store`. Return HTTP 503 JSON with the message, code, and `Cache-Control: no-store` for other API requests. Satisfies **AC-2**, **AC-3**, **AC-4**, **AC-8**.
4. Add `app/api/auth/status/route.ts`: `GET`, dynamic, no store, returns `{ locked: isAppLocked(), code: APP_LOCKDOWN_CODE, message: APP_LOCKDOWN_MESSAGE }`. It must not import the Supabase client. Satisfies **AC-5**.
5. Add the open tab check to `app/(dashboards)/layout.tsx`. On mount, on `visibilitychange` when visible, and every 5 minutes, fetch `/api/auth/status?t=${Date.now()}` with `cache: 'no-store'`. If `locked` is true, call `router.replace('/locked')`. Do not call `supabase.auth.signOut()`. Clean up the timer and listener. Satisfies **AC-6**.
6. Update `public/sw.js` so `/api/auth/status` and `/locked` bypass the service worker cache and use the network. Keep the existing network first HTML behavior for other pages. Satisfies **AC-10**.
7. Add the lockdown guard to `requireAuth` in `lib/auth-middleware.ts`. Place the check at the top, before `supabaseAdmin.auth.getUser`. If `isAppLocked()` and `!isLockdownExemptPath(req.nextUrl.pathname)`, throw `new ApiError(APP_LOCKDOWN_CODE, APP_LOCKDOWN_MESSAGE, 503)`. The existing `handleApiError` returns the message and code for 503. Verify the allowed push routes still work. Satisfies **AC-7**, **AC-8**.
8. Add `APP_LOCKDOWN=false` to `.env.local` (local only) and update `project_state.md` with the variable, its true values, the Vercel redeploy step, the local restart step, and the notification exceptions. Note that a Vercel environment change needs a new deployment. Satisfies **AC-11**.
9. Run `npx tsc --noEmit`, `npm run lint`, and `npm run build`. Run the critical test scenarios with `APP_LOCKDOWN=true` and `false`, including page redirects, API 503s, allowlisted cron and push routes, blocked send and debug routes, static assets, open tab redirect, and unlock to login. Confirm no migration, no auth sign out, and no new package was added. Satisfies **AC-1** through **AC-12**.

## Verification

Completed 2026-12-17.

- **Static checks**: `npx tsc --noEmit` passes. ESLint passes on all changed TypeScript and TSX files. `node --check public/sw.js` passes.
- **Build**: `npm run build` succeeds on Next.js 16.2.6. The route report lists `/locked` and `/api/auth/status` as dynamic and recognizes `Proxy (Middleware)`.
- **Unit harness**: 42 assertions pass. They cover the true and false flag values, the exempt and blocked path list (including trailing slashes and prefix traps), the exported code and message, `requireAuth` returning 503 with `PLAN_EGRESS_LIMIT` for a normal route while locked, and `requireAuth` still reaching its auth check for the exempt `/api/push/cleanup` route.
- **HTTP harness**: 45 checks pass against `next start` with `APP_LOCKDOWN=true` and `APP_LOCKDOWN=false`.
  - Locked: `/`, `/login`, `/admin`, `/driver`, `/auth/callback`, and `/auth/set-password` return 307 to `/locked` with `Cache-Control: no-store`. `/locked` returns 200 with the exact message, `PLAN_EGRESS_LIMIT`, a Reload link, noindex metadata, and no-store. Static files and a `/_next/static` script return 200.
  - Locked APIs: `/api/manage-users` returns 503 JSON with the exact message and code plus no-store. `/api/push/send` and `/api/push/debug` return 503 with `PLAN_EGRESS_LIMIT`.
  - Allowed while locked: `/api/auth/status` returns 200 `{ locked: true, code, message }` with no-store. `/api/cron/notifications` reaches its own auth check (401 with a wrong secret, 400 on an unknown type with the correct secret and no notification sent). `/api/push/subscribe` and `/api/push/unsubscribe` reach validation (400), and `/api/push/cleanup` reaches its own handler (not 503).
  - Unlocked: `/api/auth/status` returns `locked: false`; `/locked` returns 307 to `/login`; `/login` and `/admin` return 200; `/` returns 307 to `/login`; app APIs are not locked; cron still enforces its secret.
- **Code inspection**: The new lock path contains no Supabase client, no `signOut`, and no database write. `package.json` is unchanged. The login page is unchanged. The open-tab check is wired in the dashboards layout for mount, visibility, and a 5-minute interval; it was not exercised in a live browser because no valid test session was used.

## Consequences

**Positive**:
- One server variable locks all normal app access and Next.js APIs.
- Nothing in the database changes, no account is deactivated, and no token is revoked at lock time. Setting the variable back to false and redeploying restores access.
- Scheduled notifications and push subscription routes keep running.
- The lock screen gives the exact message and code; the status endpoint lets open tabs leave within 5 minutes or on focus.
- No new package, no migration, no new secret.

**Negative / tradeoffs**:
- On Vercel, the switch is not instant. It applies on the next deployment. Changing the variable alone does not update a running deployment.
- The gate is identity blind. There is no admin bypass; getting in while locked means setting the variable to false and redeploying.
- A technical user with valid Supabase credentials can still call Supabase directly. The gate is not a database security boundary; pausing Supabase would stop notifications.
- Open tabs can keep some Supabase reads or live subscriptions until the next focus or the 5 minute check. The redirect then unmounts the dashboard.
- Pressing Reload on the lock screen after unlock sends the user to `/login`, and the login page signs them out on all devices. A user who goes straight to a dashboard URL after unlock can still use the kept session.
- Unsaved form input is lost when a tab is redirected. Server data is untouched.
- Offline or cached PWA pages may still render from the service worker, but their data calls fail. Queued offline driver actions stay in the browser database and sync after unlock.
- Manual push test routes are blocked, so the test notifications page cannot send while locked.
- Every Vercel environment that should be locked must set the variable; preview deployments stay open if the variable is absent.

**Neutral**:
- New files: `lib/app-lockdown.ts`, `proxy.ts`, `app/locked/page.tsx`, `app/api/auth/status/route.ts`.
- Changed files: `lib/auth-middleware.ts`, `app/(dashboards)/layout.tsx`, `public/sw.js`, `project_state.md`, `.env.local` (untracked).
- The request gate runs on every request except static files; the check is a single environment read.
- `/api/auth/status` is public and reveals the lock state and message.
- The login page's sign out behavior is unchanged.
- No database migration.

## Follow-up

- [ ] Review the existing authorization on `/api/push/send` and `/api/push/debug`. During normal operation any signed in user can call send, and debug can read another user's subscription diagnostics by user id. This spec blocks them only while locked.
- [ ] Remove the hardcoded fallback `CRON_SECRET` in `supabase/functions/scheduled-notifications/index.ts` and fail closed when the secret is missing. This is outside the lockdown feature but affects the cron route that stays open.
- [ ] If instant toggling becomes a real need, revisit a runtime config source such as Vercel Edge Config or a settings table. The current design needs a redeploy.
- [ ] Decide whether the lock screen should show a support contact or link when the plan is upgraded. The current copy tells the user to contact the admin without a link.

## Migration plan

**Strategy**: feature-flagged. The environment variable is the flag.

**Phases**:
1. Deploy the code with `APP_LOCKDOWN=false` or unset in Production, Preview, and Development. Normal login, APIs, and notifications work as today. Check that `/api/auth/status` returns `locked:false`.
2. When the egress limit is exceeded, set `APP_LOCKDOWN=true` in Vercel and redeploy. Smoke test: `/login` goes to `/locked`, APIs return 503, cron and push subscription routes still work, and open tabs leave within 5 minutes or on focus.
3. To restore, set `APP_LOCKDOWN=false` and redeploy. `/locked` sends users to `/login`.

**Rollback**: set `APP_LOCKDOWN=false` and redeploy, or revert the code commit. The code defaults to unlocked when the variable is unset. No database rollback.

**Risks**: a deployment is required for each toggle, so it is not instant. Preview deployments stay unlocked if the variable is not set there. Direct Supabase calls are not blocked. Open tabs can keep activity until their next check. Service worker caches can hide the lock page unless the bypass ships in the same deployment. The login page's all device sign out runs on the unlock path.
