# Security Hardening

<!-- [CUSTOM — Angkon's fork] 2026-12-26, after roadmap #1–#9. -->

Invite-only signup + extra security headers + audit. Full picture,
dashboard checklist and incident steps: **`docs/SECURITY.md`**.

## What changed

- **Public signup closed by default.** `/signup` without an
  invitation token redirects to `/login` (middleware guard); the
  signup page shows an invite-only notice; the login page hides
  "Create account". Re-open only with
  `NEXT_PUBLIC_ALLOW_SIGNUP=true` (first-owner bootstrap), then
  remove it.
- **Invite signup is server-side.** Invited staff still create
  their account from the invite link, but the browser now calls
  `POST /api/auth/invite-signup`: rate-limited, invitation token
  validated first (`peek_invitation`), user created with the
  service role (email pre-confirmed), then the client signs in and
  continues to `/join/<token>` to redeem. This keeps onboarding
  working after public signups are turned OFF in Supabase — the
  hard lock (dashboard step, see `docs/SECURITY.md`).
- **Password floor 10** for new accounts (was 6).
- **Headers**: added `Cross-Origin-Opener-Policy: same-origin`,
  `X-Permitted-Cross-Domain-Policies: none`, CSP `object-src
'none'` + `upgrade-insecure-requests` on top of the existing
  upstream set (HSTS, nosniff, frame DENY, referrer, permissions,
  CSP report-only).

## Audit summary (2026-12-26)

- API routes: authenticated routes use role checks
  (`requireRole`/`getCurrentAccount`), `/api/v1/*` uses scoped API
  keys, cron endpoints fail closed without their secret, WhatsApp
  webhook fails closed without `META_APP_SECRET` + valid HMAC,
  WooCommerce webhook verifies per-account secret HMAC,
  backup/import are admin-only, invitation peek/redeem are
  rate-limited with hashed 256-bit tokens. `/api/health` is public
  by design (status + version only, no data).
- RLS: every table has RLS enabled; custom tables (075–081) are
  account-scoped with viewer read-only; secret-bearing tables
  revoke `anon`/`authenticated` access to secret columns.
- Secrets: no committed secrets found; `.env*` gitignored
  (`.env.example` excepted). This repo is public — keep it that
  way.

## How to test after merge

1. Incognito → `crm.miyardokan.com/signup` → lands on `/login`,
   no "Create account" link.
2. Settings → Members → invite a dummy email → open invite link
   incognito → create account (password ≥10) → lands in the
   account with the invited role.
3. Existing owner login still works.
4. Then do the dashboard steps in `docs/SECURITY.md` (Supabase
   signups OFF first, Cloudflare Access next) and repeat test 2 —
   invite signup must still work with Supabase signups off.

Unit tests: `npx vitest run src/features/security-hardening/logic.test.ts`

## Limitations

- CSP is report-only until soaked; then enforce.
- Invite links are bearer tokens — treat like passwords.
- Rate limiting is in-memory (single instance).
