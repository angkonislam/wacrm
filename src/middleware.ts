import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // [CUSTOM EDIT] Speed (2026-12-29): verify the session JWT locally
  // (getClaims, JWKS cached in-process) instead of a Supabase network
  // round-trip on EVERY request (navigation, prefetch, API). Only a
  // signature-valid, unexpired token counts. Anything else (expired,
  // missing, unverifiable) falls back to getUser() below, which is
  // also the path that refreshes/rotates the refresh token — so the
  // issue-#288 cookie handling further down is unchanged. This only
  // decides page redirects; API routes + RLS still enforce access.
  let user: { id: string } | null = null
  try {
    const { data: claimsData } = await supabase.auth.getClaims()
    const sub = claimsData?.claims?.sub
    if (typeof sub === 'string' && sub) user = { id: sub }
  } catch { /* fall through to getUser */ }
  if (!user) {
    const { data } = await supabase.auth.getUser()
    user = data.user
  }

  // getUser() transparently refreshes an expired access token, which
  // ROTATES the refresh token and writes the new cookies onto
  // `supabaseResponse` via setAll() above. Any response we return in
  // place of `supabaseResponse` (every redirect / JSON branch below)
  // is a fresh object that does NOT carry those Set-Cookie headers, so
  // the rotated token never reaches the browser. The next request then
  // replays the old, now-consumed refresh token, the refresh fails, and
  // the session wedges — the user gets a broken reload after idling and
  // can only recover by manually clearing cookies (issue #288). Copy the
  // refreshed cookies onto whatever response we hand back to fix that.
  const withRefreshedCookies = <T extends NextResponse>(response: T): T => {
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie)
    })
    return response
  }

  // Auth pages - redirect to dashboard if already logged in.
  // Exception: when an invite token is in the query string we
  // send the already-signed-in user to /join/<token> instead so
  // they can accept the invitation in one click. Without this,
  // a forwarded invite link to someone who's already signed in
  // would silently drop them on /dashboard.
  if (user && (
    request.nextUrl.pathname === '/login' ||
    request.nextUrl.pathname === '/signup' ||
    request.nextUrl.pathname === '/forgot-password'
  )) {
    const url = request.nextUrl.clone()
    const inviteToken = request.nextUrl.searchParams.get('invite')
    if (
      inviteToken &&
      (request.nextUrl.pathname === '/login' ||
        request.nextUrl.pathname === '/signup')
    ) {
      url.pathname = `/join/${encodeURIComponent(inviteToken)}`
      url.search = ''
    } else {
      url.pathname = '/dashboard'
      url.search = ''
    }
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // [CUSTOM EDIT] Invite-only signup (security hardening): without an
  // invite token, /signup is closed unless the operator explicitly
  // re-opened public signup (NEXT_PUBLIC_ALLOW_SIGNUP=true, e.g.
  // first-owner bootstrap). Server-side guard — the signup page also
  // hides the form, and Supabase signups should be OFF (docs/SECURITY.md).
  if (
    !user &&
    request.nextUrl.pathname === '/signup' &&
    process.env.NEXT_PUBLIC_ALLOW_SIGNUP !== 'true' &&
    !request.nextUrl.searchParams.get('invite')
  ) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = ''
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // Protected pages - redirect to login if not authenticated
  // Every top-level route under src/app/(dashboard)/ belongs here —
  // middleware.test.ts reads that directory and fails on a missing one.
  // [CUSTOM EDIT] '/orders' + '/products' are custom dashboard pages
  // (roadmap #1/#7) — they were missing here, so signed-out visitors
  // got the app shell instead of a /login redirect (data was still
  // RLS-protected). Found in the 2026-12-26 security audit.
  const protectedPaths = ['/dashboard', '/inbox', '/contacts', '/pipelines', '/broadcasts', '/automations', '/flows', '/agents', '/notifications', '/settings', '/orders', '/products', '/facebook', '/instagram', '/tiktok', '/website', '/reports', '/email', '/calls', '/attribution', '/connections', '/omni'] // [CUSTOM EDIT] custom dashboard pages
  if (!user && protectedPaths.some(path => request.nextUrl.pathname.startsWith(path))) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // API routes that need auth (not webhooks)
  if (!user && request.nextUrl.pathname.startsWith('/api/whatsapp/') &&
      !request.nextUrl.pathname.includes('/webhook')) {
    return withRefreshedCookies(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    )
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
