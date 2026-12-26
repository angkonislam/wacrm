# Custom Features Guide & Registry (Angkon's fork)

Goal: add new features easily, and still take upstream wacrm updates with minimum conflict.
**Start with [AGENTS.md](AGENTS.md)** — it explains upstream vs custom, the
golden rules, architecture, and known issues. This file is the detailed
registry of every custom change in this fork.

How to spot custom code: files under `src/features/` are 100% custom;
`// [CUSTOM — Angkon's fork]` headers mark custom-added files;
`// [CUSTOM EDIT]` comments mark the exact spots changed inside upstream
files. Everything unmarked is upstream [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm) (MIT).

## Golden rules
1. `main` = live site. Hostinger auto-deploys every push/merge to `main`. Never experiment directly on `main`.
2. New feature = new branch `feature/<name>` -> Pull Request -> check the Hostinger preview URL -> merge to `main`. Merging is the deploy.
3. Custom code lives in `src/features/<feature-name>/` (logic, components, hooks). The page route goes in `src/app/(dashboard)/<feature-name>/page.tsx` and stays thin, importing from `src/features/<feature-name>/`.
4. Reuse what exists: UI from `src/components/ui/`, Supabase clients from `src/lib/supabase/`, existing types from `src/types/`. Read `AGENTS.md` first - this Next.js version has breaking changes.
5. Avoid editing upstream core files. If a core edit is unavoidable (e.g. a sidebar link), keep it to the smallest possible lines, mark it with a `// [CUSTOM EDIT]` comment, and log it in the tables below.
6. Database change = ONE new file in `supabase/migrations/` with the next number (e.g. `073_orders.sql`). Never edit an old migration. On merge to `main`, GitHub Actions applies new migrations automatically.
7. Secrets live only in Hostinger Environment Variables and GitHub Actions secrets. Never commit `.env.local` or any key. This repo is public.
8. Before merging: `npm run lint`, `npm run typecheck`, targeted tests, `npm run build` must pass. (Full upstream test suite has pre-existing failures — see AGENTS.md "Known issues".) Note: PR previews use the same Supabase database, so never test destructive data changes in a preview.

## Adding a feature (example: Orders)
1. Branch: `feature/orders`
2. Migration if needed: `supabase/migrations/073_orders.sql` (tables + RLS policies, following existing migrations as the pattern)
3. Logic/components: `src/features/orders/` (+ `README.md` in that folder: how it works, how to test)
4. Page: `src/app/(dashboard)/orders/page.tsx`
5. Sidebar link only if needed (smallest edit, `[CUSTOM EDIT]` marker, logged below)
6. Register it in the feature registry below + `src/features/README.md` index
7. Open PR, test on the Hostinger preview URL (dummy data only), merge. Done - site and database update themselves.

## Feature registry (every custom change in this fork)

| # | Feature / change | Date | Purpose | Custom files | Upstream files touched | How it works | How to test |
|---|---|---|---|---|---|---|---|
| 1 | Deploy & setup | 2026-12-25 | Host on Hostinger + Supabase with auto-deploys and auto-migrations | `.github/workflows/deploy-migrations.yml`, `CUSTOM-FEATURES.md`, `src/features/README.md`, fork section of `AGENTS.md` | `tsconfig.json` (exclude `**/*.test.ts(x)` from production typecheck; upstream test-file type errors TS1192/TS7006 broke the build) | Merge to `main` -> Hostinger deploys the site; if `supabase/migrations/**` changed, GitHub Actions runs `supabase db push --remote` against the production project (secrets in GitHub Actions secrets). PRs get Hostinger preview URLs (sharing the live DB). | Open a PR -> preview URL appears. Merge a migration -> Actions tab shows "Deploy Migrations to Production" green. |
| 2 | Manual-select broadcast | 2026-12-25 | Pick individual customers by checkbox and message them together or separately (upstream only had all/tags/custom-field/CSV audiences) | `src/features/manual-select-broadcast/` (picker UI + README) | `src/lib/broadcast-audience.ts` (+test), `src/components/broadcasts/step2-select-audience.tsx`, `src/components/broadcasts/step4-schedule-send.tsx`, `src/app/(dashboard)/broadcasts/new/page.tsx`, `src/hooks/use-broadcast-sending.ts`, `src/app/(dashboard)/contacts/page.tsx`, `messages/{en,ko,pt,es}.json` | New audience type `'manual'` carrying `contactIds`. Wizard "Pick Contacts" shows a searchable checkbox list; Contacts page "Message selected (n)" deep-links to `/broadcasts/new?contacts=<ids>`. At count/send time ids are re-validated against account-visible contacts (never trusted from the client); exclude-tag/country filters still apply. Persisted in `broadcasts.audience_filter` JSONB — **no migration**. Full detail: `src/features/manual-select-broadcast/README.md`. | Dummy contacts -> tick some on Contacts page -> "Message selected (n)" -> wizard opens with manual audience preselected; or Broadcasts -> New -> Pick Contacts. Full send needs WhatsApp + an approved template (not connected yet). Unit: `npx vitest run src/lib/broadcast-audience.test.ts` |
| 3 | MYR + BDT currencies | 2026-12-25 | Malaysian customers pay in ringgit; dashboard only offered USD etc. | — (small core edit) | `src/lib/currency.ts` (+test), `messages/{en,ko,pt,es}.json` (labels) | Two entries added to `CURRENCIES`: MYR (RM) and BDT (৳). DB CHECK on `accounts.default_currency` only requires `^[A-Z]{3}$`, so saving works with **no migration**. | Settings -> Default currency -> MYR/BDT appear and save. Unit: `npx vitest run src/lib/currency.test.ts` |
| 4 | Dependency security update | 2026-12-26 | Hostinger scan found 29 package vulnerabilities (11 high) | — | `package.json`, `package-lock.json`, `mcp-server/package-lock.json` | `npm update` within semver (178 packages) + exact bumps: next 16.4.6->16.5.3, react/react-dom 19.2.4->19.3.1. `eslint-plugin-react-hooks` pinned 7.0.1 via `overrides` (7.1.1 adds 26 lint errors on upstream code). Major bumps (eslint 10, typescript 7, etc.) deliberately left. Recount = Hostinger rescan after deploy. | `npm run lint && npm run typecheck && npm run build`; Hostinger vulnerability rescan. |
| 5 | Fork documentation | 2026-12-26 | Make upstream-vs-custom obvious for Angkon and any AI tool | Fork section of `AGENTS.md`, this registry, `src/features/README.md` index, per-feature READMEs, `[CUSTOM]`/`[CUSTOM EDIT]` marker comments | `AGENTS.md` (appended below the upstream Next.js rules; upstream block untouched) + marker comments in the files listed in rows 1-4 | Docs + comments only; zero behavior change. | Read AGENTS.md; `grep -rn "CUSTOM" src/ AGENTS.md CUSTOM-FEATURES.md` |
| 6 | Miya'R Dokan theme + branding | 2026-12-26 | Match miyardokan.com look (deep green/cream/pink badge) in light + dark; corner heading reads "Miya'R Dokan" | — (tokens + small core edits) | `src/app/globals.css`, `src/lib/themes.ts`, `src/app/layout.tsx`, `src/hooks/use-theme.tsx`, `src/components/layout/sidebar.tsx`, `src/app/(auth)/layout.tsx`, `messages/{en,ko,pt,es}.json` | Reuses upstream mode+accent system. Mode blocks re-tinted green/cream: light bg `#faf8f1`, white cards, deep-green sidebar `#0e3d24` + cream text `#f6f1de`; dark bg `#0c1a12`, card `#12241a`, sidebar `#0a2e1c` (green-tinted, not black/blue-grey). New default accent `miyardokan`: primary `#14663a` (white text) in light, brightened `#3fae6a` (dark text) in dark via a mode+theme override block; pink `#c2255c`/`#d6336c` only as `--brand-accent` (sidebar unread dot/notification badge), chart-2, sidebar-primary. Sidebar component switched to sidebar tokens + cream logo tile; other upstream accents (violet/emerald/cobalt/amber/rose) still selectable in Settings → Appearance. Accent storage key bumped to `wacrm.theme.v2` so existing browsers get the new default once. Mode: header toggle (upstream) + new toggle on auth pages; choice persists in localStorage (`wacrm.mode`), no saved choice = OS `prefers-color-scheme` (boot script + provider). Branding: Sidebar.title, signup desc, metadata description (all locales), page `<title>` default/template, auth corner brand. Repo/package name unchanged. All text/button pairs WCAG AA checked both modes. **Tweak colors later:** edit the hex tokens in the MODE blocks + `miyardokan` accent blocks in `src/app/globals.css` only — no component changes needed. | Toggle sun/moon in header and on /login; check sidebar, cards, buttons, badges in both modes; Settings → Appearance shows "Miya'R Dokan" selected by default and other accents still work. |

| 7 | Order Management (roadmap #1) | 2026-12-26 | Orders next to the customer: items, totals, COD, payment, status flow | `src/features/order-management/` (logic+tests, orders-page UI, README), `src/app/(dashboard)/orders/page.tsx` (thin route), `supabase/migrations/075_orders.sql` | `src/components/layout/sidebar.tsx` (Orders nav), `src/app/(dashboard)/contacts/page.tsx` (row menu Create order), `src/components/inbox/contact-sidebar.tsx` (Create order button), `messages/{en,ko,pt,es}.json` (Orders namespace + labels) | Account-scoped orders/order_items; RLS viewer-read/agent-write (017 pattern), composite same-account FKs (072), DB-sequence order numbers ORD-000001 unique per account, money CHECK total=subtotal+delivery-discount. Status pending→confirmed→shipped→delivered, cancel pre-delivery, return post-shipping (confirm dialog). Create from Orders page, Contacts row, or Inbox panel (`/orders?contact=<id>`); COD defaults to total; currency from account default (MYR/BDT selectable). `source` (manual/whatsapp/woocommerce/website) + payment fields ready for roadmap #2/#4; courier columns come with #3. **Preview caveat:** preview shares live DB but migration applies only on merge, so preview shows 'Orders will activate after merge' (missing-table guard). Detail: `src/features/order-management/README.md`. | Unit: `npx vitest run src/features/order-management/logic.test.ts`. After merge+migration: dummy contact → create order → status flow → payment paid; check Contacts/Inbox entry points. |

| 8 | WooCommerce Sync (roadmap #2) | 2026-12-26 | Store orders appear in CRM Orders automatically (customer, items, totals, COD, status) | `src/features/woocommerce-sync/` (logic+signature+sync+settings UI+tests+README), `src/app/api/woocommerce/settings/route.ts`, `src/app/api/woocommerce/webhook/[accountId]/route.ts`, `supabase/migrations/076_woocommerce_sync.sql` | `src/components/settings/settings-sections.ts` (WooCommerce section), `src/app/(dashboard)/settings/page.tsx` (panel), `src/features/order-management/orders-page.tsx` + `logic.ts` (source badge, external fields), `messages/{en,ko,pt,es}.json` (WooCommerce namespace) | WooCommerce order.created/order.updated webhooks -> HMAC-SHA256 verified against per-account secret (AES-256-GCM encrypted at rest, shown once, column never granted to authenticated) -> contact upsert by normalized phone -> order upsert deduped on unique (account, external_source, external_id), stale out-of-order deliveries skipped, items replaced on update. Status/payment mapping + money identity in logic.ts; Woo is source of truth for synced orders. Settings UI owner/admin only with setup steps + last event/order status. **No real store connected yet, no WhatsApp send** (hook point documented). Preview shows 'activates after merge' (migration 076 pending). Detail: `src/features/woocommerce-sync/README.md`. | Unit: `npx vitest run src/features/woocommerce-sync/logic.test.ts`. After merge + Angkon's go-ahead: generate secret in Settings -> WooCommerce, add Order created + Order updated webhooks in WooCommerce, dummy COD order appears in Orders with badge, status change follows. |

## Taking upstream updates
- About once a month: GitHub repo -> Sync fork -> Update branch. If conflicts appear, prefer upstream everywhere EXCEPT `src/features/`, `CUSTOM-FEATURES.md`, the fork section of `AGENTS.md`, `.github/workflows/deploy-migrations.yml`, and the logged core edits below.
- After syncing, check the Actions tab: new upstream migrations apply automatically. Then check the live site.

### Upstream-sync checklist
1. Note current `main` head; open the live site and confirm it loads before syncing.
2. GitHub -> Sync fork -> Update branch. Resolve conflicts with the policy above: upstream wins, except custom paths/logged core edits, where Angkon's change is re-applied on top of the new upstream code (the `[CUSTOM EDIT]` markers show exactly what to re-apply).
3. Check `package.json` still has the `eslint-plugin-react-hooks` 7.0.1 override and `tsconfig.json` still excludes test files (upstream may fix these one day — then the pin/exclude can be dropped and logged here).
4. Run `npm install`, `npm run lint`, `npm run typecheck`, targeted tests (`src/lib/broadcast-audience.test.ts`, `src/lib/currency.test.ts`), `npm run build`.
5. Push/merge to `main`; watch Hostinger deploy + GitHub Actions migrations workflow.
6. Live spot-check: site loads, Contacts page checkboxes + "Message selected" button present, Broadcasts -> New -> "Pick Contacts" present, Settings -> Default currency shows MYR/BDT.
7. Update this registry if the sync changed any custom file's shape.

## Core files I edited (keep this list current)
| File | Why | Date |
|---|---|---|
| .github/workflows/deploy-migrations.yml (new file) | Auto-apply Supabase migrations | 2026-12-25 |
| CUSTOM-FEATURES.md, src/features/README.md (new files) | This guide | 2026-12-25 |
| tsconfig.json | Exclude test files from production typecheck (upstream build error TS1192/TS7006 in src/next-config.test.ts) | 2026-12-25 |
| src/features/manual-select-broadcast/manual-contact-picker.tsx (new file) | Manual contact picker UI (checkbox list) | 2026-12-25 |
| src/lib/broadcast-audience.ts, src/lib/broadcast-audience.test.ts | New 'manual' audience type: resolve/count picked contact ids, verified against account-visible contacts | 2026-12-25 |
| src/components/broadcasts/step2-select-audience.tsx | "Pick Contacts" audience option wiring the manual picker into the wizard | 2026-12-25 |
| src/components/broadcasts/step4-schedule-send.tsx | Manual audience label in the review step | 2026-12-25 |
| src/app/(dashboard)/broadcasts/new/page.tsx | Suspense wrapper + `?contacts=` deep link preselects manual audience; pass contactIds through send/draft | 2026-12-25 |
| src/hooks/use-broadcast-sending.ts | Persist contactIds in broadcasts.audience_filter (JSONB, no migration) | 2026-12-25 |
| src/app/(dashboard)/contacts/page.tsx | "Message selected (n)" button in the bulk bar, deep-links to the broadcast wizard | 2026-12-25 |
| messages/en.json, messages/ko.json, messages/pt.json, messages/es.json | i18n keys for the manual picker and message-selected button (all locales, parity test) | 2026-12-25 |
| src/lib/currency.ts, src/lib/currency.test.ts | Add MYR (RM) and BDT (৳) to currency picker (Malaysian/Bangladeshi customers); DB CHECK already allows any 3-letter code, no migration | 2026-12-25 |
| messages/en.json, messages/ko.json, messages/pt.json, messages/es.json | Currency labels for MYR/BDT (all locales, parity test) | 2026-12-25 |
| package.json, package-lock.json, mcp-server/package-lock.json | Dependency security updates after Hostinger scan (29 vulns): npm update within semver + next 16.4.6→16.5.3, react/react-dom 19.2.4→19.3.1; eslint-plugin-react-hooks pinned 7.0.1 via overrides (7.1.1 adds lint errors on upstream code) | 2026-12-26 |
| AGENTS.md | Appended fork documentation below the upstream Next.js agent rules (upstream block untouched) so any AI tool sees upstream-vs-custom first | 2026-12-26 |
| src/features/manual-select-broadcast/README.md (new file) | Per-feature explanation: how manual-select works end-to-end + gated test steps | 2026-12-26 |
| Marker comments (`[CUSTOM]` / `[CUSTOM EDIT]`) in the custom/edited code files above | Make custom code greppable at a glance; comments only, no behavior change. JSON/lockfiles can't carry comments — they are documented in this registry instead | 2026-12-26 |
| src/app/globals.css | Miya'R Dokan theme tokens: green/cream mode surfaces (light+dark), deep-green sidebar tokens, new default `miyardokan` accent + dark-mode primary override, pink `--brand-accent` | 2026-12-26 |
| src/lib/themes.ts | Register `miyardokan` accent, make it DEFAULT_THEME, bump accent storage key to `wacrm.theme.v2` (one-time reset from old violet default) | 2026-12-26 |
| src/app/layout.tsx | Boot script: no saved mode = OS prefers-color-scheme; title branding "Miya'R Dokan"; themeColor deep green | 2026-12-26 |
| src/hooks/use-theme.tsx | Provider initial mode follows OS preference when nothing saved | 2026-12-26 |
| src/components/layout/sidebar.tsx | Sidebar uses sidebar tokens (deep green + cream), cream logo tile, pink unread dot/notification badge, admin chip cream-on-green | 2026-12-26 |
| src/app/(auth)/layout.tsx | Corner branding "Miya'R Dokan" + light/dark toggle on login/signup/forgot/reset | 2026-12-26 |
| messages/en.json, messages/ko.json, messages/pt.json, messages/es.json | Branding: Sidebar.title = "Miya'R Dokan", signup desc + metadata description (all locales) | 2026-12-26 |
| supabase/migrations/075_orders.sql (new file) | Order Management schema: orders + order_items, RLS, order-number sequence | 2026-12-26 |
| src/features/order-management/ (new folder), src/app/(dashboard)/orders/page.tsx (new file) | Order Management UI + logic + tests + README (roadmap #1) | 2026-12-26 |
| src/components/layout/sidebar.tsx | Orders nav item (ShoppingBag icon) | 2026-12-26 |
| src/app/(dashboard)/contacts/page.tsx | Row menu 'Create order' deep-linking to /orders?contact=<id> | 2026-12-26 |
| src/components/inbox/contact-sidebar.tsx | 'Create order' button in the inbox contact panel | 2026-12-26 |
| messages/en.json, messages/ko.json, messages/pt.json, messages/es.json | Orders namespace + Sidebar.orders + createOrder labels (all locales, parity test) | 2026-12-26 |
| supabase/migrations/076_woocommerce_sync.sql (new file) | WooCommerce Sync schema: orders external identity + dedupe index, woocommerce_integrations (encrypted secret, admin RLS) | 2026-12-26 |
| src/features/woocommerce-sync/ (new folder), src/app/api/woocommerce/ (new routes) | WooCommerce Sync logic/signature/sync/settings UI/tests/README + settings & webhook API (roadmap #2) | 2026-12-26 |
| src/components/settings/settings-sections.ts, src/app/(dashboard)/settings/page.tsx | WooCommerce settings section + panel wiring | 2026-12-26 |
| src/features/order-management/orders-page.tsx, src/features/order-management/logic.ts | Source badge in Orders list; external_* fields on Order type | 2026-12-26 |
| messages/en.json, messages/ko.json, messages/pt.json, messages/es.json | WooCommerce namespace (all locales, parity test) | 2026-12-26 |
