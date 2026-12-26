# START HERE — আগে এটা পড়ো 🇧🇩

<!-- [CUSTOM — Angkon's fork] Written for Angkon first, AI agents second. -->

এই ফাইলটা তোমার (Angkon) জন্য — সহজ বাংলায় পুরো software-টা বোঝার জন্য।
কোনো AI agent-কে কাজ দিলে তাকে বলবে: **"আগে START-HERE.md আর AGENTS.md পড়ো, তারপর কাজ করো।"**

## এটা কী?

এটা তোমার দোকানের **CRM software** — WhatsApp-এ customer-এর message, order, COD টাকা, courier tracking, product stock, broadcast message — সব এক জায়গায়।
Live ঠিকানা: **https://crm.miyardokan.com** (শুধু তোমার email-এর code দিয়ে ঢোকা যায়)।

## কোনটা fork, কোনটা তোমার বানানো?

সহজ উদাহরণ: একটা তৈরি বাড়ি (fork) কিনে তুমি নিজের মতো করে নতুন ঘর যোগ করেছো।

- **Fork (তৈরি পাওয়া):** [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm) — অন্য developer-এর open-source (MIT license, মানে ফ্রি ব্যবহার + বদলানো + বিক্রি সব allowed) WhatsApp CRM। Inbox, contacts, broadcast, automation, pipeline — এগুলো ওখান থেকেই এসেছে। **এই অংশে হাত না দেওয়াই নিয়ম**, যাতে ওদের নতুন update সহজে নেওয়া যায়।
- **তোমার বানানো (custom):** `src/features/` folder-এর ভেতরের সবকিছু — Order, WooCommerce sync, Courier, Payment, Bangla UI, Opt-in/Opt-out, Product Catalog, Customer History, Backup, Security, Manual-select broadcast। এছাড়া MYR/BDT currency, Miya'R Dokan logo/branding।
- **চেনার উপায়:** code-এ `[CUSTOM]` লেখা থাকলে সেটা তোমার যোগ করা file, `[CUSTOM EDIT]` থাকলে তৈরি file-এর ওই জায়গাটুকু বদলানো হয়েছে। বাকি সব fork-এর।
- **পুরো তালিকা:** [CUSTOM-FEATURES.md](CUSTOM-FEATURES.md) — কোন feature কবে, কেন, কোন file-এ, কিভাবে কাজ করে, কিভাবে test করবে।
- **AI agent-এর নিয়মকানুন:** [AGENTS.md](AGENTS.md) — architecture, golden rules, feature বানানোর ধাপ।

## System-টা কিভাবে চলে? (এক নজরে)

| অংশ                 | কোথায়                      | কাজ                                                                               |
| ------------------- | -------------------------- | --------------------------------------------------------------------------------- |
| Website (CRM)       | Hostinger                  | `main` branch-এ merge হলেই নিজে নিজে live হয়ে যায়                                 |
| Database            | Supabase (Singapore, free) | Customer, order, সব data; নতুন table-এর file (migration) merge হলেই নিজে তৈরি হয়   |
| দরজার তালা          | Cloudflare Access          | শুধু `admin@miyardokan.com`-এ code যায়; বাইরের কেউ login page-টাই দেখে না           |
| Code                | GitHub `angkonislam/wacrm` | এই repo-টাই সবকিছুর মূল কপি                                                         |
| WhatsApp            | এখনো connect হয়নি          | Connect করলে Meta-র official API দিয়ে message যাবে (template message-এ টাকা লাগে) |
| দোকান (WooCommerce) | এখনো connect হয়নি          | Connect করলে website-এর order নিজে নিজে CRM-এ আসবে                                |

## নতুন feature কিভাবে যোগ হয়?

1. আলাদা branch-এ feature বানানো হয় (`src/features/<নাম>/` folder-এ, সঙ্গে README)
2. Pull Request (PR) খোলা হয় — তুমি merge-এর option-এ tap করলেই live
3. Database লাগলে একটা নতুন migration file (075, 076… এভাবে নম্বর বাড়ে) — পুরনো file কখনো বদলানো হয় না
4. Merge = deploy। আলাদা করে কিছু upload করতে হয় না

## Fork-এর update কিভাবে নেবে?

মাসে একবার GitHub-এ **Sync fork → Update branch**। ঝামেলা (conflict) হলে নিয়ম: সব জায়গায় ওদের নতুনটা নাও, শুধু `src/features/`, `CUSTOM-FEATURES.md`, `AGENTS.md`-এর fork অংশ আর `[CUSTOM EDIT]` জায়গাগুলোতে তোমারটা রাখো। বিস্তারিত checklist CUSTOM-FEATURES.md-তে আছে।

## Logo বদলাতে চাইলে (নিজের version-এর জন্য)

শুধু **একটা file বদলালেই হবে:** `public/logo-icon.svg` (sidebar + login page-এর corner logo)।
Browser tab-এর ছোট icon-এর জন্য `src/app/icon.svg` — একই ছবি ওখানেও বসাতে হবে। বড় logo: `public/logo-wide.svg`।
নাম বদলাতে চাইলে: `messages/*.json`-এ `Sidebar.title` আর `src/app/layout.tsx`-এর title।

## ভাষা (Bangla UI)

Bangla পুরো তৈরি আছে, কিন্তু এখনো চালু করা হয়নি (site English-এ চলছে)।
চালু করতে Hostinger-এ `NEXT_PUBLIC_APP_LOCALE=bn` বসিয়ে redeploy — ফিরতে চাইলে `en`।

## সাবধানতা

- **সপ্তাহে একবার backup নাও:** Settings → Backup → Full backup download। Supabase free plan-এ নিজে থেকে backup হয় না।
- **Secret কখনো code-এ লিখবে না** — password/key থাকে Hostinger আর GitHub-এর secret জায়গায়। এই repo public।
- Staff-কে শুধু invite দিয়ে ঢোকাবে, কাজ শেষ হলে member remove করে দেবে।
- Supabase token-এর মেয়াদ **March 2027** — তার আগে renew না করলে নতুন migration নিজে নিজে apply হবে না।

## For AI agents (precise pointers)

1. Read `AGENTS.md` (golden rules, architecture, env var names, known issues), then `CUSTOM-FEATURES.md` (registry of every custom change + core-edits table + upstream-sync checklist).
2. Custom code: `src/features/<feature>/` (+ README per feature). Upstream core edits are minimal, `[CUSTOM EDIT]`-marked, and logged. Fork point: upstream commit `d5b642f`; `git diff d5b642f HEAD` = every custom change (106 files at audit 2026-12-26).
3. `main` = live (Hostinger auto-deploy + Supabase migrations auto-apply). Branch → PR → merge only on Angkon's approval; no preview showing (his standing process).
4. i18n: five locales in parity (`messages/{en,bn,ko,pt,es}.json`), test-enforced. New strings go in all five.
5. Verify: `npm run lint` (0 errors; 39 pre-existing warnings), `npm run typecheck`, targeted tests (`npx vitest run src/features src/i18n/messages.test.ts`), `npm run build`. Full suite has ~178 pre-existing upstream failures — judge by no NEW failures.
6. Security layers + dashboard state: `docs/SECURITY.md`. PR previews share the LIVE database — never destructive tests or real sends from preview.
