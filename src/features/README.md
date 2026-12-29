# src/features — Angkon's custom features

Everything in this folder is **custom code added in Angkon's fork** of
[ArnasDon/wacrm](https://github.com/ArnasDon/wacrm). Upstream wacrm has
no `src/features/` folder. Keep upstream core files untouched so wacrm
updates sync cleanly; when a core edit is unavoidable, mark it with a
`// [CUSTOM EDIT]` comment and log it in `CUSTOM-FEATURES.md`.

**Read first:** `START-HERE.md` (simple Bangla overview for Angkon) + `AGENTS.md` (repo root) — upstream vs custom map,
golden rules, architecture, known issues.
**Full registry:** `CUSTOM-FEATURES.md` (repo root) — every custom
change with files, how it works, and how to test.

## Custom feature index

| Feature                                                      | Purpose                                                                                                                         | Details                                                                |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| [order-management](order-management/README.md)               | Orders next to the customer: items, totals, COD, payment status, pending→delivered flow (roadmap #1)                            | [order-management/README.md](order-management/README.md)               |
| [woocommerce-sync](woocommerce-sync/README.md)               | WooCommerce store orders sync into CRM Orders via signed webhooks (roadmap #2)                                                  | [woocommerce-sync/README.md](woocommerce-sync/README.md)               |
| [courier-tracking](courier-tracking/README.md)               | Courier + tracking number/link on orders, in-transit/overdue views, copy-ready customer message — MY + BD presets (roadmap #3)  | [courier-tracking/README.md](courier-tracking/README.md)               |
| [payment-status](payment-status/README.md)                   | Payment ledger: partial/advance, COD collection, refunds, per-currency totals/summary, Woo reconcile (roadmap #4)               | [payment-status/README.md](payment-status/README.md)                   |
| [security-hardening](security-hardening/README.md)           | Invite-only signup, password floor 10, extra headers, audit fixes; layers + dashboard checklist in `docs/SECURITY.md`           |
| [manual-select-broadcast](manual-select-broadcast/README.md) | Pick individual contacts by checkbox (wizard "Pick Contacts" or Contacts page "Message selected") and broadcast to exactly them | [manual-select-broadcast/README.md](manual-select-broadcast/README.md) |

| [bangla-ui](bangla-ui/README.md) | Full Bangla (bn) locale, bn-BD formatting, Hind Siliguri fallback; switch via NEXT_PUBLIC_APP_LOCALE=bn (roadmap #5) | [bangla-ui/README.md](bangla-ui/README.md) |
| [opt-in-out](opt-in-out/README.md) | Marketing consent: opted-out contacts always excluded from marketing broadcasts, STOP/START keywords, badges/filter/bulk (roadmap #6) | [opt-in-out/README.md](opt-in-out/README.md) |
| [product-catalog](product-catalog/README.md) | Products + stock: catalog picker in orders, decrement on confirm / restore on cancel-return, low-stock, CSV, Woo product sync (roadmap #7) | [product-catalog/README.md](product-catalog/README.md) |
| [customer-history](customer-history/README.md) | Customer summary + timeline, segments (New/Repeat/VIP/Risky/Inactive), segment filter → Message selected, repeat-rate/top-customer stats, Order again — computed, no migration (roadmap #8) | [customer-history/README.md](customer-history/README.md) |
| [backup-export](backup-export/README.md) | One-click full JSON backup + CSV exports + safe import/restore + weekly reminder — Supabase free plan has no auto backup (roadmap #9) | [backup-export/README.md](backup-export/README.md) |
| [facebook-channel](facebook-channel/README.md) | Facebook Page Messenger inbox + comment-to-DM keyword automation, channel-agnostic tables for IG/Website/TikTok (Phase 2 #1) | [facebook-channel/README.md](facebook-channel/README.md) |
| [meta-profile](meta-profile/README.md) | FB/IG sender name/avatar fetch + contact creation + comment-thread reply routing + Meta error surfacing (migration 103) | [meta-profile/README.md](meta-profile/README.md) |
| [instagram-channel](instagram-channel/README.md) | Instagram DM/story/comment inbox + comment-to-DM per post/Reel, IG contacts (Phase 2 #2) | [instagram-channel/README.md](instagram-channel/README.md) |
| [tiktok-channel](tiktok-channel/README.md) | TikTok DM inbox + DM keyword auto-reply, TikTok contacts; NO comment-to-DM, approval-gated (Phase 2 #4) | [tiktok-channel/README.md](tiktok-channel/README.md) |
| [website-chat](website-chat/README.md) | Website live-chat widget (one-line snippet) + Website inbox + FAQ auto-reply + name/phone contact capture; self-built, no approval (Phase 2 #3) | [website-chat/README.md](website-chat/README.md) |

| [call-centre](call-centre/README.md) | Call centre lite: click-to-call (tel:/wa.me/copy) + quick-log outcomes + callback queue + per-agent confirmation rate; NO PBX/provider connect, recording link paste-only (migration 093) | [call-centre/README.md](call-centre/README.md) |
| [canned-responses](canned-responses/README.md) | Saved replies with /shortcut in every inbox (WhatsApp/FB/IG/TikTok/Website), usage count, Bangla+English seed examples; extends upstream quick_replies (Chatwoot-gap #1) | [canned-responses/README.md](canned-responses/README.md) |
| [labels-team-assign](labels-team-assign/README.md) | Colored conversation labels + assign to team member in every inbox (WhatsApp/FB/IG/TikTok/Website), filters mine/unassigned/by label/by assignee; Settings → Labels CRUD + seed examples (Chatwoot-gap #2) | [labels-team-assign/README.md](labels-team-assign/README.md) |
| [automation-rules](automation-rules/README.md) | Business-hours away reply + cross-channel keyword auto-replies (WhatsApp/FB/IG/TikTok/Website), cooldowns, simulate box; migration 088 (Chatwoot-gap #3) | [automation-rules/README.md](automation-rules/README.md) |

| [reports](reports/README.md) | Reports page (staff replies + first-response, channel volume/resolutions, sales per currency, broadcast performance) + CSAT 1-5 ratings (manual Ask rating link / keyword reply, auto-send toggle OFF by default); migration 089 (Chatwoot-gap #4) | [reports/README.md](reports/README.md) |
| [email-inbox](email-inbox/README.md) | Customer email threads: Resend inbound webhook (live-ready) + SMTP/Resend replies; IMAP stub being removed (Chatwoot-gap #5) | [email-inbox/README.md](email-inbox/README.md) |
| [pwa-push](pwa-push/README.md) | Installable PWA (manifest/SW/offline, shell-only cache) + Web Push for new messages/orders/assigned, per-user toggles, hand-rolled VAPID/aes128gcm — OFF until VAPID env set (Chatwoot-gap #6) | [pwa-push/README.md](pwa-push/README.md) |
| [ai-sales-agent](ai-sales-agent/README.md) | Catalog-grounded AI sales replies + chat order-taking + handover (WhatsApp/FB/IG/TikTok/Website), OFF by default, draft-first, env-only provider key (feature 6 of 8) | [ai-sales-agent/README.md](ai-sales-agent/README.md) |
| [connections](connections/README.md) | Connections hub: all 9 connections (WhatsApp/FB/IG/TikTok/Website/Email/WooCommerce/AI Agent/Notifications) as brand-icon cards with Connected/Turned off/Not connected status + last activity; click opens setup inside Connections (Settings rail cleaned, PR #31 dedupe); no migration, registry rows 31+33 | [connections/README.md](connections/README.md) |
| [ad-attribution](ad-attribution/README.md) | First-party ad attribution: UTM/click-id capture (website widget first-touch, Woo order meta, manual campaign, comment-to-DM rule tag) + /attribution report (delivered revenue per currency, confirmation/return rates, manual ad spend, cost-per-delivered, ROAS, CSV); migration 094, registry row 30 | [ad-attribution/README.md](ad-attribution/README.md) |

Small custom changes that live as marked edits inside upstream files
(not folders here): MYR/BDT currencies (`src/lib/currency.ts`),
dependency security update (`package.json`), Miya'R Dokan logo/branding
(`public/logo-icon.svg`, sidebar/auth corner, favicon), deploy workflow
(`.github/workflows/deploy-migrations.yml`), tsconfig test exclude.
See the registry in `CUSTOM-FEATURES.md`.

## Adding a new feature here

1. One folder per feature: `src/features/<feature-name>/` with logic,
   components, hooks, and a `README.md` (how it works, how to test).
2. Thin page route: `src/app/(dashboard)/<feature-name>/page.tsx`
   importing from the feature folder.
3. Custom files get a `// [CUSTOM — Angkon's fork]` header comment.
4. Register it in the index above + `CUSTOM-FEATURES.md` registry.
5. Branch `feature/<name>` -> PR -> direct merge option for Angkon
   (no preview showing — standing process 2026-12-26) -> merge on
   his tap = deploy. Test after merge with dummy data.
| [branding](branding/README.md) | Customizable company name + logo in Settings → Branding (sidebar/auth/tab), defaults shipped, migration 096 | [branding/README.md](branding/README.md) |
| [role-permissions](role-permissions/README.md) | 4 roles + sensitive agent switches + View as role preview, migration 097 | [role-permissions/README.md](role-permissions/README.md) |
| [phone-input](phone-input/README.md) | Auto country code + flag selector on every phone entry (widget auto-detect via cf-ipcountry, contacts, orders, templates, CSV import); local number in, E.164 stored | [phone-input/README.md](phone-input/README.md) |
| [omni-inbox](omni-inbox/README.md) | Omni Inbox (all channels one list) + sidebar Inbox renamed WhatsApp + customer phone/email/page details in channel headers, no migration | [omni-inbox/README.md](omni-inbox/README.md) |
| [attachments](attachments/README.md) | Image/file attachments all channels (FB/IG/Website/Email, TikTok best-effort), migration 098 |
