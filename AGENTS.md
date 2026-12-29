<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Angkon's wacrm fork — read this first (humans and AI tools)

This repo, **angkonislam/wacrm**, is a fork of the open-source
[ArnasDon/wacrm](https://github.com/ArnasDon/wacrm) (MIT license): a
self-hostable WhatsApp CRM built on Next.js + Supabase — shared inbox,
contacts, sales pipelines, broadcasts, no-code automations.

**Almost everything here is upstream code.** Angkon's own changes are
small, deliberate, and marked. This file tells you exactly which parts
are custom so any person or AI tool can work here safely without
guessing.

## How to tell upstream from custom at a glance

| Signal                                            | Meaning                                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| File under `src/features/`                        | 100% custom (Angkon's own feature code)                                                           |
| Comment starting `// [CUSTOM — Angkon's fork]`    | Whole file is custom-added                                                                        |
| Comment starting `// [CUSTOM EDIT]`               | Upstream file; only the marked spot was changed                                                   |
| `CUSTOM-FEATURES.md`, this section of `AGENTS.md` | Custom documentation / registry                                                                   |
| Everything else                                   | Upstream wacrm — treat as read-only unless a change is truly unavoidable, then mark it and log it |

The full registry of every custom change (feature, date, files, how it
works, how to test) is in **[CUSTOM-FEATURES.md](CUSTOM-FEATURES.md)**.
Per-feature explanations live in `src/features/<feature>/README.md`.
When in doubt, `git log` shows it: upstream history ends at the fork
point; every commit after that is Angkon's.

## Custom changes so far (summary — details in CUSTOM-FEATURES.md)

1. **Deploy/setup (2026-12-25)** — `.github/workflows/deploy-migrations.yml`
   (auto-apply Supabase migrations on merge to `main`), `tsconfig.json`
   excludes test files from production typecheck, fork guides.
2. **Manual-select broadcast (2026-12-25)** — pick individual contacts
   with checkboxes for a broadcast, from the wizard ("Pick Contacts")
   or the Contacts page ("Message selected"). See
   `src/features/manual-select-broadcast/README.md`.
3. **MYR + BDT currencies (2026-12-25)** — Malaysian Ringgit (RM) and
   Bangladeshi Taka (৳) added to the currency picker.
4. **Dependency security update (2026-12-26)** — packages updated after
   a Hostinger vulnerability scan (Next.js, React, etc.).
5. **Miya'R Dokan branding + logo (2026-12-26)** — corner heading
   reads "Miya'R Dokan", logo tile `public/logo-icon.svg` in
   sidebar + auth pages, favicon `src/app/icon.svg`. NOTE: the
   deep-green/cream theme tried the same day was REMOVED at
   Angkon's request (audit PR) — upstream light/dark + accent
   options are back as-is; a saved `miyardokan` accent falls back
   to violet. Superseded for name/logo by Settings → Branding (item 33 below); `public/logo-icon.svg` is now only the default. Details: CUSTOM-FEATURES.md #6/#17.
   **Start here:** `START-HERE.md` (simple Bangla overview).
6. **Order Management (2026-12-26, roadmap #1)** — orders +
   order_items (migration 075), Orders page, create from Contacts /
   Inbox panel. See `src/features/order-management/README.md`.
   Roadmap approved 2026-12-26, one by one: #1 order management,
   #2 WooCommerce sync, #3 courier tracking, #4 payment status,
   #5 Bangla UI, #6 opt-in/opt-out, #7 product catalog,
   #8 customer history, #9 backup/export — **all nine done
   2026-12-26**. Each was its own
   branch/PR/merge-approval cycle.
7. **WooCommerce Sync (2026-12-26, roadmap #2)** — signed
   order.created/order.updated webhooks sync store orders into
   Orders (migration 076, dedupe on external id, secret encrypted
   - shown once, Connections → WooCommerce). No real store connected
     yet; no WhatsApp send. See
     `src/features/woocommerce-sync/README.md`.
8. **Courier Tracking (2026-12-26, roadmap #3)** — courier +
   tracking number/URL on orders (migration 077), MY + BD presets,
   in-transit/overdue views, copy-ready customer message. No
   courier API keys, no WhatsApp send. See
   `src/features/courier-tracking/README.md`.
9. **Payment Status (2026-12-26, roadmap #4)** — payment ledger
   (migration 078): partial/advance, COD collection, refunds,
   per-currency totals/summary (MYR/BDT never mixed), Woo ledger
   reconcile (manual entries never clobbered). No payment
   gateway, no WhatsApp send. See
   `src/features/payment-status/README.md`.
10. **Bangla UI (2026-12-26, roadmap #5)** — full `bn` locale
    (`messages/bn.json`, mirrors en), bn-BD formatting, Hind
    Siliguri font fallback. Default stays en; switch via
    `NEXT_PUBLIC_APP_LOCALE=bn` + redeploy. See
    `src/features/bangla-ui/README.md`.
11. **Opt-in/Opt-out (2026-12-26, roadmap #6)** — marketing consent
    on contacts (migration 079); opted-out contacts are ALWAYS
    excluded from marketing broadcasts (every audience type incl.
    manual-select + resume), Utility templates not blocked;
    STOP/বন্ধ and START/হ্যাঁ keywords auto-update via the webhook.
    See `src/features/opt-in-out/README.md`.
12. **Product Catalog (2026-12-26, roadmap #7)** — products +
    stock ledger (migration 080), Products page (search/category/
    low-stock, CSV import/export, copy-ready message), catalog
    picker in order creation; stock decrements on confirm,
    restores on cancel/return (idempotent ledger); WooCommerce
    product webhooks upsert/archive and Woo stock overwrites CRM
    stock for Woo products (order movements skip them — no double
    count). See `src/features/product-catalog/README.md`.
13. **Customer History (2026-12-26, roadmap #8)** — computed, NO
    migration: per-customer summary + timeline (orders/payments/
    notes), segments New/Repeat/VIP (RM500 / ৳10,000 delivered)/
    Risky (3+ orders, ≥40% cancelled+returned)/Inactive (60+ days),
    badges + account-wide segment filter feeding Message selected,
    repeat-rate + top-5-per-currency stats, Order again prefill.
    Money always per currency (MYR/BDT never mixed). See
    `src/features/customer-history/README.md`.
14. **Backup / Export (2026-12-26, roadmap #9 — roadmap complete ✅)** —
    Settings → Backup (owner/admin): one-click full JSON backup
    (contacts+opt-in, orders+items, payments, products, tags,
    templates, broadcasts, automations; secrets NEVER exported),
    CSV downloads (Excel/Bangla BOM), import/restore with dry-run
    preview + dedupe (phone/SKU/external id; never deletes or
    overwrites), weekly reminder via migration 081 last-export
    stamp. Supabase free plan has no automatic backups — this is
    the safety net; weekly routine + Supabase Pro option in
    `src/features/backup-export/README.md`.

15. **Security Hardening (2026-12-26, after roadmap)** —
    invite-only signup by default (`NEXT_PUBLIC_ALLOW_SIGNUP=true`
    re-opens; invited staff created server-side after token
    validation so Supabase signups can stay OFF), password floor
    10, extra headers, `/orders`+`/products` middleware gating fix.
    Full layers + dashboard checklist + incident steps:
    `docs/SECURITY.md`. Cloudflare Access (only
    admin@miyardokan.com, webhook/health bypass) + Supabase
    signup-off were DONE in the dashboard 2026-12-26.

16. **Facebook channel (2026-12-26, Phase 2 #1)** — Messenger
    inbox + comment-to-DM keyword automation (migration 082,
    channel-agnostic tables for Instagram/Website/TikTok next).
    Connections → Facebook connects a Page (token encrypted, never
    shown again); webhook signature vs `META_APP_SECRET`
    fail-closed; 24h reply window + 7-day private-reply rules
    enforced. Needs `META_APP_SECRET` env + Cloudflare Access
    bypass `/api/facebook/webhook/*`. No real Page connected
    yet. See `src/features/facebook-channel/README.md`.
    Phase 2 order: Facebook → Instagram → Website → TikTok.
17. **Instagram channel (2026-12-26, Phase 2 #2)** — IG DM inbox
    + story replies/mentions + comment-to-DM keyword automation
    (different keyword per post/Reel), reusing migration 082
    channel tables + migration 083 (contacts.instagram_id —
    IG customers become CRM contacts, phone ''; linked Page ID
    column). Connections → Instagram connects a professional
    account linked to a Facebook Page (Page token encrypted).
    Webhook `/api/instagram/webhook/*`, same `META_APP_SECRET`.
    Backend connect deferred with Facebook (Angkon, 2026-12-26)
    — code only, no real account connected. See
    `src/features/instagram-channel/README.md`.
18. **TikTok channel (2026-12-26, Phase 2 #4)** — TikTok DM
    inbox + DM keyword auto-reply (NO comment-to-DM — TikTok
    does not offer it for our region; customer must DM first,
    48h reply window), reusing migration 082 channel tables +
    migration 084 (contacts.tiktok_id, phone '';
    external_conversation_id for replies). Connections → TikTok
    connects a Verified Business account (token encrypted).
    Webhook `/api/tiktok/webhook/*`, signature vs
    `TIKTOK_APP_SECRET` fail-closed. Backend connect deferred
    until TikTok grants Business Messaging API access
    (security review, approval uncertain) — code only. See
    `src/features/tiktok-channel/README.md`.

19. **Website live chat (2026-12-26, Phase 2 #3)** — self-built
    chat widget for the shop site (one-line snippet,
    `public/chat-widget.js`) + Website inbox + FAQ keyword
    auto-reply + name/phone contact capture, reusing migration
    082 channel tables + migration 085 (widget config JSONB,
    conversation page_url). Public widget API
    `/api/website/widget/<siteKey>`: domain allowlist (CORS) +
    rate limit + spam guard; site key is public by design.
    Connections → Website chat (admin) generates key/snippet.
    NOT installed on miyardokan.com yet — go-live needs the
    snippet pasted + Cloudflare Access bypass for
    `/chat-widget.js` and `/api/website/widget/*`. See
    `src/features/website-chat/README.md`.

20. **Canned Responses (2026-12-26, PR #19, Chatwoot-gap #1)** — saved
    replies with `/shortcut` in every inbox (WhatsApp/Facebook/
    Instagram/TikTok/Website/Email), searchable picker, click inserts
    editable text (never auto-sends), usage count, Bangla+English
    seed examples in Settings → Quick replies. Extends upstream
    `quick_replies` via migration 086 (shortcut + usage_count) —
    no duplicate table. See
    `src/features/canned-responses/README.md`.
21. **Labels + Team Assign (2026-12-27, PR #20, Chatwoot-gap #2)** —
    colored conversation labels (Urgent, Payment pending, Complaint,
    VIP seeds) attachable in every inbox via polymorphic
    `conversation_labels` (channel + conversation id, migration
    087); Settings → Labels CRUD; assign/unassign team member
    (WhatsApp reuses upstream `assigned_agent_id`, channels get the
    same column); filters mine/unassigned/by label/by assignee in
    WhatsApp + channel lists. Viewer read-only, agent+ edit. See
    `src/features/labels-team-assign/README.md`.
22. **Automation Rules (2026-12-27, PR #22, Chatwoot-gap #3)** —
    business-hours away reply (per-account timezone, default
    `Asia/Kuala_Lumpur`, + weekly hours incl. overnight, editable
    message, toggle, 12h default cooldown) + keyword rules
    (keywords, exact/contains, scope all/one channel, reply,
    cooldown) across WhatsApp / Facebook / Instagram / TikTok /
    Website, migration 088. Settings → Automation rules
    (owner/admin edit, viewer read-only, simulate box sends
    nothing). Keyword beats away; echo/STOP/opt-out/reply-window
    gates first; cooldown claimed atomically; engine never throws
    (webhook ack safe). No channel connected yet, so sends are
    unproven live. See `src/features/automation-rules/README.md`.
23. **Reports + CSAT (2026-12-27, PR #23, Chatwoot-gap #4)** — Reports
    page (today/7d/30d/custom): per-staff replies + first-response
    median/avg, channel volume/resolutions, orders/sales per
    currency (MYR/BDT separate), broadcast performance — computed
    from existing tables. CSAT 1-5: manual "Ask rating" in every
    inbox (one-time public `/rate/<token>` link, 7-day expiry,
    token stored hashed) or lone "1".."5" keyword reply; auto-send
    on WhatsApp close is an admin toggle OFF by default. Migration
    089. Rating links need Cloudflare Access bypasses for `/rate/*`
    + `/api/reports/csat/rate/*` (not added yet). See
    `src/features/reports/README.md`.
24. **Email inbox (2026-12-27, PR #24, Chatwoot-gap #5)** — customer
    email threads (channel='email' on 082 tables + migration 090).
    Connections → Email (admin): Resend inbound webhook (signing
    secret + Full-access API key, encrypted, never shown/exported).
    Inbound live-ready via Resend webhook (Svix signature
    fail-closed, body fetched via Receiving API, Message-ID
    threading, contact upsert by email); reply via built-in minimal
    SMTP client or Resend API, blocked until configured+enabled.
    IMAP fetch/"Sync now" is an honest stub being removed in the
    cleanup branch — do not build on it. Needs Cloudflare Access
    bypass `/api/email/webhook/*`. No real mailbox connected, no
    real email sent. See `src/features/email-inbox/README.md`.
25. **PWA + push notifications (2026-12-27, PR #25, Chatwoot-gap #6)** —
    installable PWA (manifest standalone, start `/dashboard`) +
    service worker caching shell/static ONLY (never API/auth/
    customer data) + offline page + install banner/iOS steps in
    Connections → Notifications. Web push hand-rolled with
    node:crypto (VAPID + aes128gcm; no `web-push` pkg), migration
    091 push_subscriptions + per-user prefs/toggles, own-rows RLS.
    OFF until Angkon sets `NEXT_PUBLIC_VAPID_PUBLIC_KEY` /
    `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` in Hostinger (key-gen
    steps in README); missing env shows setup-needed, never
    crashes. No public bypass for `/api/push/*`. See
    `src/features/pwa-push/README.md`.
26. **AI Sales Agent (2026-12-27, PR #26)** — catalog-grounded sales
    replies + order-taking + handover for WhatsApp/FB/IG/TikTok/
    Website, **OFF by default at every level** (account +
    per-channel toggles off, draft mode default), provider key
    env-only (`AI_AGENT_API_KEY`, Gemini OpenAI-compatible default
    endpoint), migration 092 (extends upstream `ai_usage_log`, no
    duplicate). Connections → AI Agent (test box sends nothing).
    Key not activated yet. See
    `src/features/ai-sales-agent/README.md`.
27. **Call Centre Lite (2026-12-27, PR #27)** — click-to-call
    (tel:/wa.me/copy number) on contact, order detail, and inbox
    panel; quick-log outcomes into `call_logs` (migration 093);
    callback queue on the Calls page + dashboard widget; per-agent
    counts + confirmation rate today/7d; order "Call to confirm"
    moves pending → confirmed only on the staff member's ticked
    dialog checkbox + Save, never automatic. Recording URL is
    paste-only. **NO PBX/provider connect.** See
    `src/features/call-centre/README.md`.
28. **Ad Attribution (2026-12-27, PR #28)** — first-party campaign
    capture (UTM + fbclid/gclid/ttclid + landing/referrer): website
    widget first-touch, WooCommerce order meta, manual
    order/contact campaign field, FB/IG comment-to-DM rule campaign
    tag. `attribution` JSONB on contacts/orders/
    channel_conversations; `ad_spend` manual spend (admin-only
    RLS). `/attribution` report: delivered revenue per currency
    (MYR/BDT separate), confirmation/return rates,
    cost-per-delivered + ROAS when spend entered, CSV. No
    cross-site tracking. Migration 094. See
    `src/features/ad-attribution/README.md`.
29. **Audit fixes (2026-12-27, PR #29)** — settings i18n keys, header
    titles, toggle/empty-state/mobile fixes across channel setup
    panels. No migration.
30. **Connections hub (2026-12-27, PR #30)** — `/connections` page
    (sidebar above Settings, name is just "Connections"): all 9
    connections as cards with real brand-colour icons (WhatsApp,
    Facebook, Instagram, TikTok, Website, Email, WooCommerce,
    AI Agent, Notifications), Connected/Turned off/Not connected
    status + last activity via viewer+ `GET /api/connections`
    (secrets never returned, has* booleans only). No migration.
    See `src/features/connections/README.md`.
31. **Connections dedupe (2026-12-27, PR #31)** — connection setup
    lives ONLY inside Connections (`/connections?setup=…`, back
    link to all cards); the Settings rail no longer lists
    WhatsApp/Facebook/Instagram/TikTok/Website/Email/WooCommerce/
    AI Agent/Mobile; old `/settings?tab=<connection>` links
    redirect to Connections. Non-connection settings (profile,
    templates, quick replies, labels, automation rules, backup,
    members, API keys, …) stay in Settings. **When writing docs or
    UI text, say "Connections → X" for connection setup, never
    "Settings → X".**
32. **Cleanup (2026-12-27)** — docs updated through PR #31 with ONE
    backend-connect checklist (in CUSTOM-FEATURES.md); sidebar hides
    upstream Pipelines/Automations/Flows/AI Agents nav (routes kept);
    IMAP password stub removed; rate limits on AI draft/test + push;
    full backup includes chat history; migration 095 revokes
    `channel_integrations.verify_token` column SELECT from
    anon/authenticated.
33. **Company branding (2026-12-28)** — software is NOT hard-coded
    to Miya'R Dokan: owner/admin sets company name + logo in
    Settings → Branding, editable any time (migration 096,
    `accounts.brand_name/brand_logo`, logo = validated data URL
    ≤256KB or https URL). Shows in sidebar corner, auth pages,
    browser tab title + favicon; empty = shipped defaults.
    Public endpoint returns the brand only for single-account
    deployments. See `src/features/branding/README.md`.

34. **Role permission switches + View as role (2026-12-28)** — 4 roles
    stay simple; Settings → Team members → Roles & permissions card (no separate
    section; old ?tab=roles redirects there) switches for agent
    broadcast (server-enforced), export (UI; backup already admin),
    delete (RLS migration 097), money/reports (nav/UI). Defaults all
    ON. Owner/admin "View as" lower role with banner; preview blocks
    mutations, never grants access. See
    `src/features/role-permissions/README.md` (incl. reverse-check audit).

35. **Phone country code auto + selector (2026-12-29)** — every
    place a phone is typed: local number only, flag+dial-code
    selector (Malaysia +60 / Bangladesh +880 pinned), stored
    E.164. Website widget preselects from Cloudflare
    `cf-ipcountry` and the server re-normalizes capture;
    contacts create/edit + detail, order new-customer, template
    call-button, CSV import default-country. Typed `+880…`/`880…`
    never doubles. No migration. See
    `src/features/phone-input/README.md`.

36. **Omni Inbox (2026-12-29)** — sidebar Inbox renamed
    **WhatsApp** (route `/inbox` kept); new `/omni` lists every
    channel conversation latest-first with platform badge/unread/
    filter/search, click deep-links into the channel panel
    (`?c=<id>`); channel headers show customer phone/email (Website
    also page URL). No migration. See
    `src/features/omni-inbox/README.md`.

37. **FB/IG profile + reply fixes (2026-12-30)** — sender
    name/avatar fetched from Graph (was raw PSID/IGSID as name),
    FB contacts created, Meta send errors shown in UI,
    comment threads reply via private reply, WebM voice as
    file, atomic unread (migration 103). See
    `src/features/meta-profile/README.md`.

**Current state (through PR #31):** all code above is merged and
live, but **no backend is connected yet** — WhatsApp number,
Facebook Page, Instagram, TikTok, website snippet, WooCommerce
store, email (Resend), AI key, and PWA VAPID keys are all still
deferred, and the Cloudflare Access bypasses for the new channel
webhooks are not added yet. The single ordered connect checklist
is in CUSTOM-FEATURES.md → "Backend connect checklist (the ONE
place)". Bangla UI is merged but NOT switched on (site runs
English; `NEXT_PUBLIC_APP_LOCALE=bn` + redeploy turns it on).

## Architecture in brief

- **App:** Next.js (App Router) + React + TypeScript, Tailwind,
  next-intl (locales: en, ko, pt, es, bn — keep all five in parity; bn is custom, roadmap #5).
- **Database/Auth:** Supabase (Postgres + Row Level Security).
  Migrations in `supabase/migrations/`, numbered, applied in order.
- **WhatsApp:** official WhatsApp Cloud API (Meta). One WhatsApp
  number per account/dashboard. Roles: owner / admin / agent / viewer.
- **Hosting:** Hostinger (managed Node.js). `main` branch auto-deploys
  to the live site: https://crm.miyardokan.com
  Every Pull Request gets a Hostinger preview URL.
- **Database deploys:** merging to `main` runs
  `.github/workflows/deploy-migrations.yml`, which applies any new
  migrations to the production Supabase project (Singapore region,
  free plan) automatically. No manual SQL step.
- ⚠️ **PR previews share the LIVE Supabase database.** Never test
  destructive data changes, real message sends, or deletes from a
  preview. Use dummy contacts only.

## Golden rules (do not break these)

1. **`main` = live.** Never experiment directly on `main`. Every change:
   branch `feature/<name>` → Pull Request → merge on Angkon's approval.
   Merging is the deploy. **Angkon's standing process (2026-12-26):
   NO preview showing — build it, bring the direct merge option,
   merge on his tap, then it goes live.** (Previews still exist and
   share the live DB; just don't make him review one.)
2. **Custom code goes in `src/features/<feature-name>/`** (logic,
   components, hooks) with a thin page route in
   `src/app/(dashboard)/<feature-name>/page.tsx` importing from it.
   Reuse `src/components/ui/`, `src/lib/supabase/`, `src/types/`.
3. **Avoid editing upstream core files.** If unavoidable, make the
   smallest possible edit, add a `// [CUSTOM EDIT]` comment at the
   spot, and log the file in CUSTOM-FEATURES.md (core-edits table +
   feature registry). New custom files get a
   `// [CUSTOM — Angkon's fork]` header comment.
4. **Database change = ONE new migration file** with the next number
   (e.g. `supabase/migrations/073_orders.sql`), tables + RLS policies
   following existing migrations as the pattern. Never edit an old
   migration. It applies automatically on merge to `main`.
5. **Secrets never go in code or docs.** They live only in Hostinger
   Environment Variables and GitHub Actions secrets. Never commit
   `.env.local` or any key value. This repo is public.
6. **i18n parity:** any new UI string goes into all five files
   `messages/en.json`, `messages/ko.json`, `messages/pt.json`,
   `messages/es.json`, `messages/bn.json` (a test enforces parity).
   Locale is build-time via `NEXT_PUBLIC_APP_LOCALE` (default en;
   `bn` = Bangla UI, roadmap #5 — see `src/features/bangla-ui/`).
7. **Verify before merging:** `npm run lint`, `npm run typecheck`,
   targeted tests for what you touched, `npm run build` — all must
   pass (see Known issues about the full test suite).

## Adding a feature, step by step

Example: an Orders feature.

1. Branch: `feature/orders`
2. Migration if needed: `supabase/migrations/<next-number>_orders.sql`
3. Logic/components: `src/features/orders/` (+ a `README.md` in that
   folder explaining how it works and how to test it)
4. Page: `src/app/(dashboard)/orders/page.tsx` (thin wrapper)
5. Sidebar link only if needed — smallest edit, `[CUSTOM EDIT]`
   marker, logged in CUSTOM-FEATURES.md
6. Register the feature in CUSTOM-FEATURES.md (registry table) and
   `src/features/README.md` (index)
7. Open PR and bring Angkon the direct merge option (no preview
   showing — his standing process, 2026-12-26). Merge on his tap;
   site + database update themselves. Test after merge on the live
   site with dummy data.

## Taking upstream updates (syncing the fork)

About once a month: GitHub repo → **Sync fork** → Update branch.
If conflicts appear:

- Prefer **upstream** everywhere EXCEPT: `src/features/`,
  `CUSTOM-FEATURES.md`, this fork section of `AGENTS.md`,
  `.github/workflows/deploy-migrations.yml`, and the logged core edits
  in CUSTOM-FEATURES.md — there, keep Angkon's version and re-apply
  the small marked edits on top of the new upstream code.
- After syncing, check the GitHub Actions tab: new upstream migrations
  apply automatically. Then open the live site and confirm it loads,
  and spot-check the custom features (manual-select picker, MYR/BDT
  in Settings → Deals & currency).
- Full checklist: CUSTOM-FEATURES.md → "Upstream-sync checklist".

## Environment variables (names only — values live in Hostinger/GitHub)

Set in Hostinger Environment Variables for the live site (and previews):

- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
  `SUPABASE_SERVICE_ROLE_KEY` — Supabase connection
- `ENCRYPTION_KEY` — encrypts stored WhatsApp/Meta tokens
- `NEXT_PUBLIC_SITE_URL` — public site URL
- `NEXT_PUBLIC_APP_LOCALE` — default UI locale
- `NEXT_PUBLIC_ALLOW_SIGNUP` — leave UNSET (invite-only signup;
  `true` only for first-owner bootstrap)
- `TRUSTED_CLIENT_IP_HEADER` — set `cf-connecting-ip` behind
  Cloudflare so rate limiting sees the real client IP
- `META_APP_SECRET` — only needed once WhatsApp/Meta is connected
  (not set yet)
- `TIKTOK_APP_SECRET` — only needed once TikTok Business
  Messaging is approved + connected (not set yet)
- `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
  `VAPID_SUBJECT` — Web Push (Chatwoot-gap #6); not set yet,
  generation steps in `src/features/pwa-push/README.md`
- `AI_AGENT_API_KEY` (+ optional `AI_AGENT_BASE_URL`,
  `AI_AGENT_MODEL`, `AI_AGENT_PRICE_PER_1K_TOKENS_USD`) — AI
  Sales Agent provider key, env-only, never stored in the CRM;
  unset = agent cannot call any provider (feature 6 of 8)

GitHub Actions secrets (used by the migrations workflow):
`SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_ID`.
Note: the Supabase access token used by GitHub Actions expires
periodically and must be renewed in Supabase → Account → Access
Tokens, then updated in GitHub repo Settings → Secrets, or automatic
migrations stop. (Current token `wacrm-github-actions` expires **25 March 2027** — renew before then.)

Other optional env vars exist in upstream code (AI provider, cron,
invite hosts, etc.) — search `process.env.` in `src/` for the list.

## Known issues / current state

- **Upstream test suite is broken upstream** (pre-existing, not caused
  by this fork): `npm run test` has ~178 failures (audit recount
  2026-12-26: 178 failed / 1804 passed; failures are upstream
  WhatsApp/webhook suites), and the CI "Test"
  step fails on `main` too. Lint, typecheck, build, and targeted
  tests for custom code pass. Judge your change by: lint + typecheck
  - targeted tests + build, and no NEW test failures vs the baseline.
- **No backend is connected yet** (through PR #31): no WhatsApp
  number/templates, no Facebook Page / Instagram / TikTok account,
  website snippet not installed, no WooCommerce store, no email
  mailbox, AI key not activated, VAPID keys not set, and the new
  channel webhook Cloudflare Access bypasses are not added.
  Broadcast sending therefore cannot be tested end-to-end; test
  with dummy contacts. Connect steps, easiest first:
  CUSTOM-FEATURES.md → "Backend connect checklist (the ONE place)".
- **Bangla UI merged but not switched on** — live site is English
  until `NEXT_PUBLIC_APP_LOCALE=bn` is set in Hostinger + redeploy.
- **One WhatsApp number per account.** More numbers need separate
  accounts/deployments.
- **Supabase free plan has no automatic backups.** Before real client
  production use, add a backup plan.
- `eslint-plugin-react-hooks` is pinned to 7.0.1 via `overrides` in
  `package.json` (7.1.1 introduces lint errors on upstream code).
  Don't unpin without checking lint.

## Where things live

| Thing           | Where                                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| Live site       | https://crm.miyardokan.com (Hostinger, deploys from `main`)                                           |
| PR previews     | Hostinger preview URL on each Pull Request (shares live DB!)                                          |
| Database        | Supabase project (Singapore region, free plan)                                                        |
| Migrations      | `supabase/migrations/` → auto-applied by `.github/workflows/deploy-migrations.yml` on merge to `main` |
| Custom features | `src/features/` + registry in `CUSTOM-FEATURES.md`                                                    |
| Upstream        | https://github.com/ArnasDon/wacrm (MIT)                                                               |
