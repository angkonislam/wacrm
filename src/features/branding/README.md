<!-- [CUSTOM — Angkon's fork] -->
# Company branding (customizable name + logo)

The software is **not hard-coded to one company**. Whoever runs it
sets their own company name and logo in **Settings → Branding** and
can change them any time. Requested by Angkon 2026-12-28: sell/give
the CRM to a client and their name + logo shows, not Miya'R Dokan.

## How it works

- Stored per account: `accounts.brand_name` + `accounts.brand_logo`
  (migration `096_company_branding.sql`). NULL/empty = shipped
  defaults (`Miya'R Dokan` + `public/logo-icon.svg`), so nothing
  breaks before anyone customizes.
- **Settings → Branding** (owner/admin edit; agent/viewer read-only
  with a note): company name field, logo upload (PNG/JPG/WebP/SVG,
  max 256 KB) or paste an https logo URL, live preview exactly like
  the sidebar corner, remove logo, reset to default.
- Logo is stored as a validated data URL (or https URL) — no
  storage bucket, so it renders on the signed-out login page too
  and stays lightweight on shared hosting. SVG is rejected if it
  contains script/event handlers, and is only ever rendered via
  `<img src>` (scripts do not run there).
- Shown in: sidebar corner (`BrandMark`), auth pages
  (login/signup/forgot/reset), browser tab title and favicon
  (client-side swap after load; server metadata keeps the default
  title as the pre-hydration fallback).
- APIs: `GET/PUT /api/branding` (member read, admin+ write,
  account-scoped, service-role with explicit account filter;
  accounts RLS from 017 is the second lock) and
  `GET /api/branding/public` for signed-out pages — returns the
  brand only when the deployment has exactly one account (one
  company per deployment); with multiple accounts it returns
  defaults and each user sees their brand after sign-in. A
  localStorage cache makes the login page show the right brand
  instantly on return visits.
- Pre-096 (preview before merge): API reports `pendingMigration`,
  Settings shows a notice, UI shows defaults — no crash.

## Limits

- One brand per account/deployment. The PWA manifest name/icon and
  website-chat widget title are separate settings (not changed here).
- Tab title/favicon swap after page load (brief default flash
  possible); full server-side per-account metadata would need the
  account resolved in the root layout.
- Behind Cloudflare Access, signed-out visitors hit Access first;
  the public branding endpoint is for the login page after Access.

## Test

- Unit: `npx vitest run src/features/branding/logic.test.ts`
- After merge: Settings → Branding → type a dummy company name,
  upload a small logo → Save → sidebar corner + browser tab change
  immediately; sign out → login corner shows it; Reset to default →
  Miya'R Dokan returns. Agent/viewer login sees it read-only.
