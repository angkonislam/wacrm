# Custom Features Guide (Angkon's fork)

Goal: add new features easily, and still take upstream wacrm updates with minimum conflict.

## Golden rules
1. `main` = live site. Hostinger auto-deploys every push/merge to `main`. Never experiment directly on `main`.
2. New feature = new branch `feature/<name>` -> Pull Request -> check the Hostinger preview URL -> merge to `main`. Merging is the deploy.
3. Custom code lives in `src/features/<feature-name>/` (logic, components, hooks). The page route goes in `src/app/(dashboard)/<feature-name>/page.tsx` and stays thin, importing from `src/features/<feature-name>/`.
4. Reuse what exists: UI from `src/components/ui/`, Supabase clients from `src/lib/supabase/`, existing types from `src/types/`. Read `AGENTS.md` first - this Next.js version has breaking changes.
5. Avoid editing upstream core files. If a core edit is unavoidable (e.g. a sidebar link), keep it to the smallest possible lines and log it in the table at the bottom of this file.
6. Database change = ONE new file in `supabase/migrations/` with the next number (e.g. `073_orders.sql`). Never edit an old migration. On merge to `main`, GitHub Actions applies new migrations automatically.
7. Secrets live only in Hostinger Environment Variables and GitHub Actions secrets. Never commit `.env.local` or any key.
8. Before merging: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` must pass. Note: PR previews use the same Supabase database, so never test destructive data changes in a preview.

## Adding a feature (example: Orders)
1. Branch: `feature/orders`
2. Migration if needed: `supabase/migrations/073_orders.sql` (tables + RLS policies, following existing migrations as the pattern)
3. Logic/components: `src/features/orders/`
4. Page: `src/app/(dashboard)/orders/page.tsx`
5. Sidebar link only if needed (smallest edit, logged below)
6. Open PR, test on the Hostinger preview URL, merge. Done - site and database update themselves.

## Taking upstream updates
- About once a month: GitHub repo -> Sync fork -> Update branch. If conflicts appear, prefer upstream everywhere EXCEPT `src/features/`, `CUSTOM-FEATURES.md`, `.github/workflows/deploy-migrations.yml`, and the logged core edits below.
- After syncing, check the Actions tab: new upstream migrations apply automatically. Then check the live site.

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
