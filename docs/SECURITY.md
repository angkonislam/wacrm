# Security — Miya'R Dokan CRM (wacrm fork)

<!-- [CUSTOM — Angkon's fork] Security hardening, 2026-12-26. -->

Goal, in Angkon's words: nobody from the open internet should be
able to get in, and malware-style attacks should not keep happening.
No single lock does that — this is layers. Each layer below says
what it stops and what still needs a dashboard step by Angkon.

## The layers

1. **Cloudflare Access (DONE 2026-12-26).**
   `crm.miyardokan.com` is behind Cloudflare Zero Trust Access;
   only `admin@miyardokan.com` (email one-time PIN, 1-month
   session) is allowed. Visitors
   without an allowed email never even see the login page.
   Webhook paths must bypass Access because Meta/WooCommerce are
   machines and cannot enter an email code — they have their own
   locks instead (layer 5):
   - Bypass (created + verified 2026-12-26): `/api/whatsapp/webhook`, `/api/woocommerce/webhook/*`, `/api/health`
   - Bypass still TO ADD before each backend connects (paths
     verified in `src/app/api` + `src/app/rate` + `public/`,
     2026-12-27; none of these backends is connected yet):
     - `/api/facebook/webhook/*` — Meta Messenger/feed events
     - `/api/instagram/webhook/*` — Meta IG DM/comment events
     - `/api/tiktok/webhook/*` — TikTok DM events
     - `/api/email/webhook/*` — Resend inbound email
     - `/api/website/widget/*` + `/chat-widget.js` — public shop
       chat widget (visitors are not staff; site key is public by
       design, domain allowlist + rate limit + spam guard apply)
     - `/rate/*` + `/api/reports/csat/rate/*` — customer CSAT
       rating page/API (one-time hashed token, 7-day expiry)
     Add each bypass only when that channel is being connected,
     in the order in CUSTOM-FEATURES.md → "Backend connect
     checklist (the ONE place)".
   - NO bypass, ever: `/api/push/*` (install/subscribe need an
     Access session; push delivery goes via the vendor push
     service), dashboard, login, and all other `/api/*`:
     Access allowlist only.
     Note: the Hostinger temporary alias domain bypasses Cloudflare.
     Treat that alias as a secret URL; do not share it. (It still has
     login + invite-only signup in front of it.)
2. **Invite-only signup (this PR).** Public self-registration is
   closed by default: `/signup` without an invitation token
   redirects to `/login`, the login page offers no "Create account",
   and invited staff accounts are created server-side only after
   the invitation token is validated
   (`POST /api/auth/invite-signup`, rate-limited). New passwords
   must be at least 10 characters. Existing logins are unaffected.
   Re-opening public signup (e.g. first-owner bootstrap on a fresh
   deployment) = set `NEXT_PUBLIC_ALLOW_SIGNUP=true` in Hostinger
   env + redeploy, then remove it again.
3. **Supabase signup lock (DONE 2026-12-26 — the hard lock).**
   "Allow new users to sign up" is **OFF** in Supabase →
   Authentication → Sign In / Providers → Email. Nobody
   can register through the Supabase API directly either. Invite
   signup (layer 2) and existing logins keep working.
   Also set Authentication → Policies / password requirements to
   minimum length 10 if available on the plan.
4. **Roles.** owner / admin / agent / viewer. Staff get the lowest
   role that lets them work: agents reply and manage orders but
   cannot change WhatsApp/WooCommerce settings, API keys, members,
   or backups (admin-only). Remove members the day they leave.
5. **Webhook signatures (the lock behind every bypass).**
   WhatsApp, Facebook, and Instagram webhooks reject everything
   unless `META_APP_SECRET` is set and the `x-hub-signature-256`
   HMAC matches (fail-closed). TikTok verifies `TikTok-Signature`
   HMAC vs `TIKTOK_APP_SECRET` + 5-minute replay window.
   WooCommerce webhooks verify the per-account secret HMAC; the
   secret is encrypted at rest and shown once. Email inbound
   verifies the Resend/Svix signature vs the saved signing secret.
   The website widget has no signature (public site key) — its
   locks are the domain allowlist (CORS), per-IP+key rate limits,
   and spam guard. CSAT rate links are one-time, hashed-token,
   7-day expiry. Cron endpoints require their shared secret and
   return 503 when unconfigured. Public API (`/api/v1/*`) requires
   scoped API keys. Invitation peek/redeem are rate-limited and
   tokens are stored hashed (256-bit).
6. **Database RLS.** Every table has Row Level Security; data is
   account-scoped, viewers read-only. Secret columns (WhatsApp
   token, WooCommerce secret) are not readable by the
   `authenticated` role at all — server-side only.
7. **Security headers.** HSTS, `X-Content-Type-Options: nosniff`,
   `X-Frame-Options: DENY` + CSP `frame-ancestors 'none'`,
   Referrer-Policy, Permissions-Policy (camera/geolocation/payment
   denied), Cross-Origin-Opener-Policy, and a
   Content-Security-Policy in **report-only** mode (upstream
   choice; enforce only after a clean period with no console
   violations — see `next.config.ts`).
8. **Secrets hygiene.** Secrets live only in Hostinger env vars and
   GitHub Actions secrets. This repo is public: never commit
   `.env*` (gitignored), tokens, or passwords. Backups exported
   from Settings → Backup never contain secrets.
9. **Weekly backup.** Supabase free plan has no automatic backups.
   Settings → Backup → download the full backup every week (the
   page warns after 7 days) and keep a copy outside Hostinger
   (PC + Drive). Code itself is safe in GitHub; data is not.

## Dashboard checklist for Angkon

Supabase signup-off + Cloudflare Access (only
`admin@miyardokan.com`) were DONE 2026-12-26; the rest is the
standing checklist. Do these in your own Chrome, in this order:

- [ ] **Supabase**: Authentication → Sign In / Providers → Email →
      "Allow new users to sign up" **OFF**. (After this security PR
      is merged and deployed — invite signup needs the new code.)
- [ ] **Cloudflare Zero Trust**: Access → Applications → add
      `crm.miyardokan.com`, policy = allow only your email(s)
      (add staff emails later, one by one). Add bypass policies
      for `/api/whatsapp/webhook` and `/api/woocommerce/webhook/*`
      only. Test in an incognito window: dashboard asks for email
      code; a wrong email gets nothing.
- [ ] **2FA everywhere**: GitHub, Hostinger, Cloudflare, Supabase,
      Meta/Facebook. Use an authenticator app; save recovery codes
      offline.
- [ ] **Passwords**: unique password per service (password
      manager). Never reuse the WordPress password anywhere here —
      the December 2026 WordPress hack must not be able to walk
      into the CRM, GitHub, or Cloudflare.
- [ ] **GitHub**: repo Settings → check who has access (only you);
      Actions secrets exist by name only (values never shown).
- [ ] **Hostinger**: set `TRUSTED_CLIENT_IP_HEADER=cf-connecting-ip`
      (site is behind Cloudflare; without it, rate limiting trusts
      forwarded headers). Env vars present by name
      (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
      `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY`,
      `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_APP_LOCALE`);
      `NEXT_PUBLIC_ALLOW_SIGNUP` must NOT be set (or not `true`).
      `META_APP_SECRET` / `TIKTOK_APP_SECRET` / `AI_AGENT_API_KEY`
      / VAPID keys get added only when that backend connects —
      see CUSTOM-FEATURES.md → "Backend connect checklist".
- [ ] **Supabase token renewal**: the GitHub Actions access token
      (`wacrm-github-actions`) expires **25 March 2027** — renew
      before then or migrations stop.

## First-owner bootstrap (new deployment only)

1. Deploy with `NEXT_PUBLIC_ALLOW_SIGNUP=true` and Supabase signups
   temporarily ON.
2. Sign up as owner, confirm email, log in, check role = owner.
3. Remove `NEXT_PUBLIC_ALLOW_SIGNUP`, redeploy, turn Supabase
   signups OFF. From then on: Settings → Members → invite staff.

## If something looks wrong (incident checklist)

1. **Lock the door first**: Cloudflare Access → remove all emails
   except yours (or pause the application to block everyone).
2. **Rotate secrets**: Supabase service-role key, `ENCRYPTION_KEY`
   (see `docs/encryption-key-rotation.md` — stored WhatsApp tokens
   must be re-entered), WooCommerce webhook secret (Connections →
   WooCommerce → regenerate, then update WooCommerce), API keys
   (Settings → API keys → revoke), cron secrets, Meta app secret.
3. **Kick sessions**: Supabase → Authentication → Users → sign out
   / ban suspicious users; remove unknown members in
   Settings → Members.
4. **Check the data**: download a backup, compare orders/contacts
   against WooCommerce; look for unknown admin users, changed
   payment details, new API keys or invitations.
5. **Restore if needed**: Settings → Backup → import the last good
   weekly backup (dry-run preview first; import never deletes).
6. Write down what happened and when, before changing anything
   else. Do not delete evidence (logs, suspicious rows) until the
   picture is clear.

## Audit findings (2026-12-26, ranked)

No High findings in code. Fixed in the security-hardening PR:
`/orders` + `/products` were missing from middleware auth gating
(data was RLS-protected; shell only); password floor raised to 10
everywhere (signup/invite/reset/settings); `.gitignore` now covers
`*.key`/`*.p12`/`*.pfx`; extra headers (COOP, cross-domain
policies, CSP object-src).

Known/accepted, in order:

1. **CSP report-only** with `unsafe-inline`/`unsafe-eval` scripts —
   enforce after a clean soak period (upstream plan).
2. **Invite links are bearer tokens** (not email-bound): anyone
   holding the link can join with any email. Treat links as
   secrets; short expiry for staff invites.
3. **Future-table RLS trap**: migration 064 default privileges
   grant `authenticated` CRUD on future tables — every new table
   MUST ship with RLS + policies in the same migration.
4. `/api/health` is public (status + version + DB probe only).
5. Viewer-role members can read settings metadata (API-key roster
   names, WhatsApp IDs — no secrets). Give viewer sparingly.
6. Rate limiting is in-memory per process (resets on restart);
   Cloudflare Access + Supabase limits are the outer walls.
7. Session cookie flags rely on `@supabase/ssr` defaults.
