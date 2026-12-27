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
   to violet. Swap `public/logo-icon.svg` (+ src/app/icon.svg) to rebrand. Details: CUSTOM-FEATURES.md #6/#17.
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
   - shown once, Settings → WooCommerce). No real store connected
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
    Settings → Facebook connects a Page (token encrypted, never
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
    column). Settings → Instagram connects a professional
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
    external_conversation_id for replies). Settings → TikTok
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
    Settings → Website chat (admin) generates key/snippet.
    NOT installed on miyardokan.com yet — go-live needs the
    snippet pasted + Cloudflare Access bypass for
    `/chat-widget.js` and `/api/website/widget/*`. See
    `src/features/website-chat/README.md`.

20. **Canned Responses (2026-12-26, Chatwoot-gap #1)** — saved
    replies with `/shortcut` in every inbox (WhatsApp/Facebook/
    Instagram/TikTok/Website), searchable picker, click inserts
    editable text (never auto-sends), usage count, Bangla+English
    seed examples in Settings → Quick replies. Extends upstream
    `quick_replies` via migration 086 (shortcut + usage_count) —
    no duplicate table. First of six Chatwoot-gap features
    (then labels/assign, automation rules, reports, email,
    mobile PWA), one by one. See
    `src/features/canned-responses/README.md`.
21-25. *(Pre-allocated in the 2026-12-27 eight-feature batch:
    labels/team-assign, automation rules, reports, email inbox,
    PWA/push — each lands with its own PR; numbering kept so
    parallel branches do not collide.)*
26. **AI Sales Agent (2026-12-27, feature 6 of 8)** —
    catalog-grounded sales replies + order-taking + handover
    for WhatsApp/FB/IG/TikTok/Website, **OFF by default at
    every level** (account + per-channel toggles off, draft
    mode default), provider key env-only (`AI_AGENT_API_KEY`,
    Gemini OpenAI-compatible default endpoint), migration 092
    (extends upstream `ai_usage_log`, no duplicate). Settings →
    AI agent (test box sends nothing). See
    `src/features/ai-sales-agent/README.md`.

21. **Labels + Team Assign (2026-12-27, Chatwoot-gap #2)** — colored
    conversation labels (Urgent, Payment pending, Complaint, VIP
    seeds) attachable in every inbox via polymorphic
    `conversation_labels` (channel + conversation id, migration
    087); Settings → Labels CRUD; assign/unassign team member
    (WhatsApp reuses upstream `assigned_agent_id`, channels get the
    same column); filters mine/unassigned/by label/by assignee in
    WhatsApp + channel lists. Viewer read-only, agent+ edit. See
    `src/features/labels-team-assign/README.md`.

22. **Automation Rules (2026-12-27, Chatwoot-gap #3)** —
    business-hours away reply (per-account timezone + weekly
    hours incl. overnight, editable message, toggle, 12h
    default cooldown) + keyword rules (keywords, exact/contains,
    scope all/one channel, reply, cooldown) across WhatsApp /
    Facebook / Instagram / TikTok / Website, migration 088
    (087 pre-allocated to Labels PR #20; registry row 24).
    Settings → Automation rules (owner/admin edit, viewer
    read-only, simulate box sends nothing). Keyword beats away;
    echo/STOP/opt-out/reply-window gates first; cooldown claimed
    atomically; engine never throws (webhook ack safe). New
    tables, not comment_automation_rules (see README). No
    channel connected yet. See
    `src/features/automation-rules/README.md`.
21. **Labels + Team Assign (Chatwoot-gap #2, PR #20 — parallel,
    not yet merged when this was written)** — registry row 23,
    migration 087. See that PR.
22. **Automation Rules (Chatwoot-gap #3, PR #21 — parallel,
    not yet merged when this was written)** — registry row 24,
    migration 088. See that PR.
23. **Reports + CSAT (2026-12-27, Chatwoot-gap #4)** — Reports
    page (today/7d/30d/custom): per-staff replies + first-response
    median/avg, channel volume/resolutions, orders/sales per
    currency (MYR/BDT separate), broadcast performance — all
    computed from existing tables, no report tables. CSAT 1-5:
    manual "Ask rating" in every inbox (one-time public
    `/rate/<token>` link, 7-day expiry, token stored hashed) or
    lone "1".."5" keyword reply; auto-send on WhatsApp close is
    an admin toggle OFF by default. Migration 089 (csat tables +
    channel_messages.sender_id + closed_at stamps; 087/088
    pre-allocated to PRs #20/#21). Cloudflare Access bypass
    needed for `/rate/*` + `/api/reports/csat/rate/*`. Parallel-PR
    merge conflicts possible (docs/messages/channel pages+syncs/
    webhook) — keep both marked blocks. See
    `src/features/reports/README.md`.

24. **Email inbox (2026-12-27, Chatwoot-gap #5 — parallel PR,
    not yet merged when this was written; items 21–23 are the
    parallel Labels/Automation/Reports PRs)** — customer email
    threads (channel='email' on 082 tables + migration 090:
    email_settings mailbox, subject/customer_email/Message-ID
    columns, contacts lower(email) index; 087/088/089
    pre-allocated to PRs #20/#21 + Reports). Settings → Email
    (admin): Resend inbound webhook (signing secret + Full-
    access API key, encrypted, never shown/exported) +
    IMAP/SMTP config. Inbound live-ready via Resend webhook
    (Svix signature fail-closed, body fetched via Receiving
    API, Message-ID threading, contact upsert by email);
    reply via built-in minimal SMTP client or Resend API,
    blocked until configured+enabled. IMAP fetch/"Sync now"
    is an honest stub (no IMAP library in deps). Needs
    Cloudflare Access bypass `/api/email/webhook/*`. No real
    mailbox connected, no real email sent. See
    `src/features/email-inbox/README.md`.
25. **PWA + push notifications (2026-12-27, Chatwoot-gap #6 —
    parallel PR, not yet merged when this was written; items
    21–24 are the parallel Labels/Automation/Reports/Email
    PRs)** — installable PWA (manifest standalone, start
    `/dashboard`, SVG logo icons; PNG 192/512 still to add) +
    service worker caching shell/static ONLY (never API/auth/
    customer data) + offline page + install banner/iOS steps in
    Settings → Mobile app. Web push hand-rolled with
    node:crypto (VAPID + aes128gcm; `web-push` pkg not in deps,
    none added), migration 091 (087–090 pre-allocated parallel)
    push_subscriptions + per-user prefs/toggles, own-rows RLS.
    Triggers fail-safe: WhatsApp/FB/IG/TikTok/Website inbound,
    Woo + manual orders, assignment. OFF until Angkon sets
    `NEXT_PUBLIC_VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` /
    `VAPID_SUBJECT` in Hostinger (key-gen steps in README);
    missing env/pre-091 shows setup-needed, never crashes.
    Cloudflare Access: install/subscribe need an Access
    session, push delivery itself goes via the vendor push
    service, tapping may hit Access login if expired — no
    public bypass for `/api/push/*`. See
    `src/features/pwa-push/README.md`.

27. **Call Centre Lite (2026-12-27)** — click-to-call
    (tel:/wa.me/copy number) on contact, order detail, and inbox
    panel; quick-log outcomes (confirmed/no-answer/busy/
    wrong-number/callback-later/cancelled-by-customer/other) into
    `call_logs` (migration 093, pre-allocated after 087–092
    sibling features); callback queue on the Calls page +
    dashboard widget; per-agent counts + confirmation rate
    today/7d; order "Call to confirm" moves pending → confirmed
    only on the staff member's ticked dialog checkbox + Save,
    never automatic. Recording URL is paste-only. **NO PBX/
    provider connect** (Twilio/Exotel/local SIP documented as
    future in the feature README; no provider code/credentials).
    See `src/features/call-centre/README.md`.

    Items 21-27 are pre-allocated to parallel PRs (labels/assign,
    automation rules, reports, email, PWA, AI agent, call centre);
    merge in migration order 087-094.

28. **Ad Attribution (2026-12-27)** — first-party campaign capture
    (UTM + fbclid/gclid/ttclid + landing/referrer): website widget
    first-touch in localStorage on the shop site only, WooCommerce
    order meta (core Order Attribution + `_utm_*` plugin keys,
    defensive), manual order/contact campaign field (empty order
    campaign inherits contact first touch), FB/IG comment-to-DM
    rule campaign tag. `attribution` JSONB on contacts (first
    touch, never overwritten) + orders (order-time snapshot) +
    channel_conversations; `ad_spend` manual spend (admin-only
    RLS). Standalone `/attribution` report (Reports page is a
    parallel unmerged PR — merge-order note in README): by
    campaign/source/medium, delivered revenue per currency
    (MYR/BDT separate), confirmation/return rates,
    cost-per-delivered + ROAS when spend entered, date range,
    CSV. No cross-site tracking. Migration 094 (087-093
    pre-allocated to parallel PRs). See
    `src/features/ad-attribution/README.md`.
29. **Connections hub (2026-12-27)** — `/connections` page (sidebar
    above Settings, name is just "Connections" per Angkon): all 9
    connections as cards with real brand-colour icons (WhatsApp,
    Facebook, Instagram, TikTok, Website globe, Email, WooCommerce,
    AI Agent Bot, Notifications bell — FB/IG separate cards),
    Connected/Turned off/Not connected status + last activity from
    existing tables via viewer+ `GET /api/connections` (secrets
    never returned, has* booleans only), click opens the existing
    Settings setup section. No migration. Mobile 2-column grid.
    See `src/features/connections/README.md`.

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
  in Settings → Default currency).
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
migrations stop. (Current token renewal due: March 2027.)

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
- **WhatsApp/Meta is not connected yet.** No real number, no approved
  message templates. Broadcast sending therefore cannot be fully
  tested end-to-end; the wizard stops at the template step. Test
  audience selection with dummy contacts instead.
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
