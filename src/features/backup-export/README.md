<!-- [CUSTOM — Angkon's fork] Backup / Export (roadmap #9) -->

# Backup / Export (roadmap #9 — last of the nine)

## কেন / Why

Supabase-এর **free plan-এ automatic backup নেই**। Database-এর কিছু
হলে customer, order, payment — সব হারাতে পারে। এই feature-টাই
safety net: **Settings → Backup** থেকে এক click-এ সব data download,
সপ্তাহে একবার।

The Supabase free plan has **no automatic backups**. This feature
is the safety net: one-click export of everything that matters,
with a weekly reminder, plus a safe import/restore.

## যা আছে / What's included

- **Full backup (JSON)** — contacts (opt-in সহ), tags + contact_tags,
  orders + order_items, order_payments, products, message_templates,
  broadcasts, automations, আর **chat history** (WhatsApp
  conversations + messages, channel conversations + messages —
  Facebook/Instagram/TikTok/Website/Email; media file নয়, শুধু
  link; format v2, v1 file import এখনো চলে, chat import-এ
  reference-only)। Filename-এ date থাকে:
  `miyardokan-crm-backup-full-YYYY-MM-DD.json`
- **CSV downloads** — contacts / orders / products / payments,
  Excel-friendly (UTF-8 BOM, তাই Bangla Excel-এ ঠিক খোলে)।
- **Secrets কখনোই export হয় না** — WhatsApp/Meta token,
  WooCommerce webhook secret, API key, encryption key বাদ; ওই
  table-গুলো (`whatsapp_config`, `woocommerce_integrations`,
  `api_keys`) পড়াই হয় না, আর বাকি সব row থেকেও secret-নামের
  key ছেঁটে ফেলা হয় (`stripSecrets`, test দিয়ে প্রমাণিত)।
  Backup file-এর ভেতরেও লেখা থাকে কী কী বাদ গেছে।
- **Import / restore** — full backup JSON অথবা এখানকার
  contacts/products/orders CSV upload → আগে **dry-run preview**
  (কয়টা যোগ হবে, কয়টা skip) → confirm করলে import।
  Dedupe: contacts phone দিয়ে, products SKU/external id দিয়ে,
  orders external id/order number দিয়ে। **Import কখনো delete বা
  overwrite করে না** — শুধু missing row যোগ করে, তাই দুইবার
  চালালেও নিরাপদ। নতুন order-এর payments-ও ফিরে আসে।
  Tags/templates/broadcasts/automations export-এ থাকে reference
  হিসেবে, auto-restore হয় না।
- **Weekly reminder** — শেষ export-এর তারিখ মনে থাকে
  (migration 081, `backup_exports`, এক account-এ এক row);
  ৭ দিনের বেশি হলে Settings → Backup-এ লাল warning।
- Owner/admin only (UI + API দুই জায়গাতেই `requireRole('admin')`),
  generation server-side, account-scoped, paginated (1000 row/page)।

## সাপ্তাহিক নিয়ম / Weekly routine

1. প্রতি সপ্তাহে একদিন **Settings → Backup → Download full backup**।
2. File-টা Google Drive / PC-তে রাখো, শেষ ৩–৪টা copy রেখে পুরনো মুছো।
3. বড় broadcast / অনেক order-এর আগেও একটা নিয়ে রাখো।

Automatic daily backup চাইলে **Supabase Pro** paid plan-এ daily
backup + point-in-time recovery পাওয়া যায় — client production-এ
গেলে ওটাই ঠিক রাস্তা, এই export তখনও দ্বিতীয় copy হিসেবে থাকবে।

## Files

- `logic.ts` — secret stripping, export shape, CSV, import dedupe
  planning, reminder (pure, tested)
- `logic.test.ts` — no-secrets, CSV Bangla round-trip, dedupe/dry-run
- `settings-panel.tsx` — Settings → Backup UI
- `src/app/api/backup/route.ts` — status + export download
- `src/app/api/backup/import/route.ts` — dry-run + import
- `supabase/migrations/081_backup_export.sql` — last-export stamp
- Core edits (marked): settings section + panel wiring, i18n
  `Backup` namespace (en+bn translated, ko/pt/es English fallback)

## Pre-merge behaviour

Migration 081 merge-এর পর apply হয়। তার আগে preview-তে export/
import কাজ করবে, শুধু last-export reminder stamp হবে না
("activates after merge" note দেখাবে) — crash নেই। Preview live
DB share করে: export read-only নিরাপদ, কিন্তু import preview থেকে
কোরো না (live data-তে dummy row ঢুকে যাবে)।

## Test

Unit: `npx vitest run src/features/backup-export/logic.test.ts`

After merge: Settings → Backup → full backup download → file খুলে
দেখো contacts/orders আছে, কোনো token/secret নেই → contacts CSV
Excel-এ Bangla ঠিক দেখায় কিনা → একই backup আবার import করে
dry-run-এ সব skipped দেখায় কিনা (duplicate হবে না) → dummy
contact মুছে import করলে ফিরে আসে কিনা।

## Limitations

- Tags/templates/broadcasts/automations are exported for reference, not auto-restored.
- Import never deletes or overwrites — restoring an older backup cannot undo newer edits.
- Manual weekly routine; no automatic scheduled backup (Supabase free plan).
