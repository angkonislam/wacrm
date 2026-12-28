# START HERE — আগে এটা পড়ো 🇧🇩

<!-- [CUSTOM — Angkon's fork] Written for Angkon first, AI agents second. -->

এই ফাইলটা তোমার (Angkon) জন্য — সহজ বাংলায় পুরো software-টা বোঝার জন্য।
কোনো AI agent-কে কাজ দিলে তাকে বলবে: **"আগে START-HERE.md আর AGENTS.md পড়ো, তারপর কাজ করো।"**

## এটা কী?

এটা তোমার দোকানের **CRM software** — customer-এর message (WhatsApp, Facebook, Instagram, TikTok, website chat, email), order, COD টাকা, courier tracking, product stock, broadcast message, report — সব এক জায়গায়।
Live ঠিকানা: **https://crm.miyardokan.com** (শুধু তোমার email-এর code দিয়ে ঢোকা যায়)।

## কোনটা fork, কোনটা তোমার বানানো?

সহজ উদাহরণ: একটা তৈরি বাড়ি (fork) কিনে তুমি নিজের মতো করে নতুন ঘর যোগ করেছো।

- **Fork (তৈরি পাওয়া):** [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm) — অন্য developer-এর open-source (MIT license, মানে ফ্রি ব্যবহার + বদলানো + বিক্রি সব allowed) WhatsApp CRM। Inbox, contacts, broadcast, automation, pipeline — এগুলো ওখান থেকেই এসেছে। **এই অংশে হাত না দেওয়াই নিয়ম**, যাতে ওদের নতুন update সহজে নেওয়া যায়।
- **তোমার বানানো (custom):** `src/features/` folder-এর ভেতরের সবকিছু (নিচের তালিকা)। এছাড়া MYR/BDT currency, Miya'R Dokan logo/branding।
- **চেনার উপায়:** code-এ `[CUSTOM]` লেখা থাকলে সেটা তোমার যোগ করা file, `[CUSTOM EDIT]` থাকলে তৈরি file-এর ওই জায়গাটুকু বদলানো হয়েছে। বাকি সব fork-এর।
- **পুরো তালিকা:** [CUSTOM-FEATURES.md](CUSTOM-FEATURES.md) — কোন feature কবে, কেন, কোন file-এ, কিভাবে কাজ করে, কিভাবে test করবে।
- **AI agent-এর নিয়মকানুন:** [AGENTS.md](AGENTS.md) — architecture, golden rules, feature বানানোর ধাপ।

## এখন কী কী আছে? (PR #31 পর্যন্ত, সব live)

সব feature-এর code তৈরি আর live — কিন্তু বাইরের service-গুলো (WhatsApp, Facebook ইত্যাদি) এখনো **connect করা হয়নি** (নিচে দেখো)।

- **দোকানের কাজ:** Order, WooCommerce sync, Courier tracking, Payment/COD হিসাব, Product catalog + stock, Customer history (কে VIP, কে risky), Backup/Export, Call Centre Lite (click-to-call + callback list), Ad Attribution (কোন ad থেকে order এলো, ROAS)
- **Message-এর channel:** WhatsApp (fork-এর), Facebook, Instagram, TikTok, Website live chat, Email inbox — প্রতিটার আলাদা inbox
- **সাহায্যকারী feature:** Manual-select broadcast (tick দিয়ে customer বেছে message), Opt-in/Opt-out (STOP বললে marketing message বন্ধ), Canned Responses (`/দাম` লিখলেই তৈরি reply), Labels + Team Assign, Automation Rules (দোকান বন্ধ থাকলে auto-reply, keyword reply; timezone default Malaysia), Reports + CSAT (staff-এর কাজের report, customer-এর 1–5 rating), AI Sales Agent (catalog দেখে reply সাজিয়ে দেয় — **default বন্ধ, draft mode**), PWA + push notification (phone-এ app-এর মতো install)
- **Connections page:** sidebar-এ **Connections** — WhatsApp/Facebook/Instagram/TikTok/Website/Email/WooCommerce/AI Agent/Notifications, এই ৯টার setup এখন **শুধু এখানেই** (Settings-এ আর নেই, পুরনো link-ও এখানেই নিয়ে আসে)। কোনটা connected, কোনটা না — card-এই দেখা যায়।
- **Bangla UI:** পুরো তৈরি, কিন্তু এখনো চালু করা হয়নি (site English-এ চলছে)। চালু করতে Hostinger-এ `NEXT_PUBLIC_APP_LOCALE=bn` বসিয়ে redeploy — ফিরতে চাইলে `en`।
- **Security:** invite-only signup (নিজে নিজে account খোলা যায় না), Cloudflare Access-এ শুধু `admin@miyardokan.com`, Supabase signup বন্ধ। বিস্তারিত: [docs/SECURITY.md](docs/SECURITY.md)

## Connect করা বাকি (একটাও এখনো হয়নি)

Code তৈরি, শুধু বাইরের account-গুলো জোড়া দেওয়া বাকি। সহজ থেকে কঠিন — এই order-এ করলেই ভালো:

1. **Website chat** — shop site-এ এক লাইনের snippet বসানো (সবচেয়ে সহজ)
2. **WooCommerce** — দোকানের order নিজে নিজে CRM-এ আসবে
3. **Facebook + Instagram** — একটা Meta app দিয়েই দুটো
4. **WhatsApp number** — Meta-র official API (template message-এ টাকা লাগে)
5. **Email** — Resend দিয়ে
6. **AI Sales Agent** — শুধু একটা API key বসানো (তারপরও draft mode-এই শুরু)
7. **Notifications** — VAPID key বসালে phone-এ push আসবে
8. **TikTok** — সবার শেষে, কারণ TikTok-এর approval লাগে (পাওয়া নিশ্চিত না)

**প্রতিটার exact ধাপ এক জায়গায় লেখা আছে:** [CUSTOM-FEATURES.md → "Backend connect checklist (the ONE place)"](CUSTOM-FEATURES.md#backend-connect-checklist-the-one-place) — Cloudflare-এ কোন কোন রাস্তা (bypass) খুলতে হবে সেটাসহ। Connect করার সময় ওই checklist-টাই follow করবে, অন্য কোথাও খুঁজতে হবে না।

## System-টা কিভাবে চলে? (এক নজরে)

| অংশ                 | কোথায়                      | কাজ                                                                               |
| ------------------- | -------------------------- | --------------------------------------------------------------------------------- |
| Website (CRM)       | Hostinger                  | `main` branch-এ merge হলেই নিজে নিজে live হয়ে যায়                                 |
| Database            | Supabase (Singapore, free) | Customer, order, সব data; নতুন table-এর file (migration) merge হলেই নিজে তৈরি হয়   |
| দরজার তালা          | Cloudflare Access          | শুধু `admin@miyardokan.com`-এ code যায়; বাইরের কেউ login page-টাই দেখে না           |
| Code                | GitHub `angkonislam/wacrm` | এই repo-টাই সবকিছুর মূল কপি                                                         |
| Channel-গুলো        | এখনো connect হয়নি          | উপরের checklist অনুযায়ী একটা একটা করে connect হবে                                   |

## নতুন feature কিভাবে যোগ হয়?

1. আলাদা branch-এ feature বানানো হয় (`src/features/<নাম>/` folder-এ, সঙ্গে README)
2. Pull Request (PR) খোলা হয় — তুমি merge-এর option-এ tap করলেই live
3. Database লাগলে একটা নতুন migration file (075, 076… এখন 094 পর্যন্ত; নম্বর বাড়ে) — পুরনো file কখনো বদলানো হয় না
4. Merge = deploy। আলাদা করে কিছু upload করতে হয় না

## Fork-এর update কিভাবে নেবে?

মাসে একবার GitHub-এ **Sync fork → Update branch**। ঝামেলা (conflict) হলে নিয়ম: সব জায়গায় ওদের নতুনটা নাও, শুধু `src/features/`, `CUSTOM-FEATURES.md`, `AGENTS.md`-এর fork অংশ আর `[CUSTOM EDIT]` জায়গাগুলোতে তোমারটা রাখো। বিস্তারিত checklist CUSTOM-FEATURES.md-তে আছে।

## কোম্পানির নাম + logo বদলাতে চাইলে

কোড বদলাতে হবে না — **Settings → Branding**-এ গিয়ে কোম্পানির নাম লিখে logo upload করলেই হবে (owner/admin পারবে, যেকোনো সময় আবার বদলানো যাবে)।
Sidebar-এর কোণা, login page আর browser tab-এ ওই নাম/logo-ই দেখাবে। খালি রাখলে বা "Reset to default" চাপলে আগের Miya'R Dokan নাম/logo ফিরে আসবে।
Client-কে দিলে তার কোম্পানির নাম/logo বসিয়ে দিলেই software-টা তার নিজের মতো দেখাবে।

## সাবধানতা

- **সপ্তাহে একবার backup নাও:** Settings → Backup → Full backup download। Supabase free plan-এ নিজে থেকে backup হয় না।
- **Secret কখনো code-এ লিখবে না** — password/key থাকে Hostinger আর GitHub-এর secret জায়গায়। এই repo public।
- Staff-কে শুধু invite দিয়ে ঢোকাবে, কাজ শেষ হলে member remove করে দেবে।
- Supabase token (`wacrm-github-actions`)-এর মেয়াদ **25 March 2027** — তার আগে renew না করলে নতুন migration নিজে নিজে apply হবে না।

## For AI agents (precise pointers)

1. Read `AGENTS.md` (golden rules, architecture, env var names, known issues), then `CUSTOM-FEATURES.md` (registry of every custom change + core-edits table + upstream-sync checklist + the ONE backend-connect checklist).
2. Custom code: `src/features/<feature>/` (+ README per feature). Upstream core edits are minimal, `[CUSTOM EDIT]`-marked, and logged. Fork point: upstream commit `d5b642f`; `git diff d5b642f HEAD` = every custom change. State through PR #31 (Connections dedupe); migrations 075–094.
3. `main` = live (Hostinger auto-deploy + Supabase migrations auto-apply). Branch → PR → merge only on Angkon's approval; no preview showing (his standing process).
4. Connection setup UI lives ONLY in Connections (`/connections?setup=…`); Settings holds non-connection settings. In docs/UI text say "Connections → X", never "Settings → X", for connection setup.
5. NO backend is connected yet (WhatsApp/FB/IG/TikTok/website snippet/Woo/email/AI key/VAPID/CSAT bypass all deferred) and Bangla UI is merged but not switched on. Connect steps: CUSTOM-FEATURES.md → "Backend connect checklist (the ONE place)" — do not invent a second list.
6. i18n: five locales in parity (`messages/{en,bn,ko,pt,es}.json`), test-enforced. New strings go in all five.
7. Verify: `npm run lint` (0 errors), `npm run typecheck`, targeted tests (`npx vitest run src/features src/i18n/messages.test.ts`), `npm run build`. Full suite has ~178 pre-existing upstream failures — judge by no NEW failures.
8. Security layers + dashboard state + webhook bypass list: `docs/SECURITY.md`. PR previews share the LIVE database — never destructive tests or real sends from preview.

## Role ও permission

৪টা role: Owner (মালিক), Admin (manager), Agent (staff), Viewer (শুধু দেখবে)। **Settings → Team members**-এর ভিতরে Roles & permissions card-এ agent-দের broadcast/export/delete/টাকা-report দেখা আলাদা switch দিয়ে বন্ধ করা যায়। Sidebar-এর নিচে **View as** দিয়ে owner/admin agent/viewer হিসেবে দেখতে পারবে কেমন দেখায় — preview-তে কিছু বদলানো যাবে না, উপরে হলুদ banner থাকবে, Exit দিলেই ফিরে আসবে।
