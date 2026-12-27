# Ad Attribution — [CUSTOM — Angkon's fork]

Which campaign/source/medium brought each order, and whether the
ad spend paid back: orders, confirmed, delivered,
cancelled/returned, **delivered revenue**, confirmation rate,
return rate, and — when an admin enters ad spend —
cost-per-delivered + ROAS. Registry row 30, migration **094**
(pre-allocated: 087 labels PR #20, 088 automation PR #21, 089
reports, 090 email, 091 pwa, 092 ai agent, 093 call centre).
AGENTS.md item 28.

> **Merge-order note:** the Reports page (089) is a parallel
> unmerged PR, so this ships as a standalone **/attribution** page
> for now. After Reports merges, this can become a Reports section
> (the aggregation in `logic.ts` is UI-free). Merge migrations in
> number order.

## How capture works (first-party only)

| Touchpoint | What is captured |
|---|---|
| Website chat widget (`public/chat-widget.js`) | On the shop site only: `utm_source/medium/campaign/content/term` + `fbclid/gclid/ttclid` from the landing URL, landing page, referrer. Stored as **first touch** in first-party `localStorage` (`wacrm_attribution_first_touch`) and sent with the chat session; server sanitizes and writes it to the conversation + contact (first-touch, never overwritten). |
| WooCommerce orders | Order meta, parsed defensively: WooCommerce Order Attribution core keys (`_wc_order_attribution_utm_*`, `_referrer`, `_session_entry`) and plugin keys (`_utm_*`, `_fbclid/_gclid/_ttclid`). Stored on the order; also fills the contact's first touch if empty. |
| Manual order create | Optional campaign field. Empty = order inherits the contact's first touch automatically. |
| Manual contact create | Optional campaign field → contact first touch. |
| Comment-to-DM rules (FB/IG) | Optional campaign tag on the rule → first touch on the conversation + contact it touches; their later orders inherit it. |

Storage: `attribution` JSONB on `contacts` (first touch, never
overwritten), `orders` (snapshot at order time) and
`channel_conversations`; `comment_automation_rules.campaign_tag`;
`ad_spend` table. RLS unchanged/account-scoped; `ad_spend` is
admin+ for read **and** write (spend is sensitive — agents/viewers
see the report without spend). Everything is graceful
pre-migration: capture no-ops, Woo sync/widget/rules keep working,
the page shows a pending note with orders as unattributed.

## Privacy

- **No cross-site tracking.** No third-party cookies, no
  fingerprinting, no data sent anywhere except this CRM.
- Widget capture runs **only on Angkon's own site** where he
  installs the snippet, and only stores the campaign parameters
  the visitor arrived with (first-party `localStorage`).
- Landing/referrer URLs are sanitized server-side: non-attribution
  query parameters (tokens, emails…) are stripped before storage.
- Click ids (fbclid/gclid/ttclid) are stored only to join the
  order back to the campaign that produced it; they are never
  sent to Meta/Google/TikTok by this feature.

## Report (/attribution)

- Date-range filter, group by **campaign / source / medium**,
  campaign filter (list built from order + spend data), CSV export
  (Excel/Bangla BOM).
- One row per dimension value **and currency** — MYR and BDT are
  never mixed. Delivered revenue counts delivered orders only;
  cancelled/returned never count. Confirmed = confirmed + shipped
  + delivered; return rate = returned / (delivered + returned).
- **Ad spend (admin CRUD):** campaign + period + amount + currency,
  entered manually (e.g. from Ads Manager). Spend counts in full
  when its period overlaps the report range (not prorated).
  Cost-per-delivered = spend / delivered; ROAS = delivered
  revenue / spend. Spend/ROAS show in the campaign view only —
  attaching campaign spend to source/medium rows would
  double-count. A campaign with spend but no orders still shows.

## Files

- `logic.ts` — UTM/click-id parse+sanitize, first-touch rule, Woo
  meta parse, aggregation, CSV. Unit-tested (`logic.test.ts`).
- `capture.ts` — server first-touch writes, rule loading, Woo
  probe; all best-effort/pre-migration safe.
- `attribution-page.tsx` + thin route
  `src/app/(dashboard)/attribution/page.tsx`.
- Marked `[CUSTOM EDIT]` touches: `public/chat-widget.js`, widget
  API route, WooCommerce `logic.ts`/`sync.ts`, Orders page +
  order type, contact form, FB/IG rule APIs/pages/syncs + shared
  `CommentRule` type, sidebar/header/middleware, messages ×5
  (en+bn translated, ko/pt/es English fallback).

## How to test

1. Unit: `npx vitest run src/features/ad-attribution/logic.test.ts`
2. After merge (migration 094 auto-applies): open the shop site
   with `?utm_source=facebook&utm_medium=cpc&utm_campaign=test_sale&fbclid=x`,
   start a website chat with name+phone → contact carries the
   first touch; create an order for that contact (campaign left
   empty) → order inherits `test_sale`.
3. Woo: place/refresh a store order whose meta has UTMs → order
   shows the campaign badge; Attribution page groups it.
4. FB/IG: set a campaign tag on a comment rule, comment the
   keyword with a dummy account → contact first touch = tag.
5. Attribution page: add ad spend for `test_sale` (admin), mark an
   order delivered → ROAS + cost-per-delivered appear; export CSV.
   Check MYR and BDT rows stay separate.

## Limitations

- First-touch only (no last-touch/multi-touch model).
- Spend is manual entry (no Ads Manager API) and not prorated
  across partial period overlaps.
- Website/TikTok keyword rules don't carry campaign tags yet
  (FB/IG comment-to-DM only, as specified).
- Orders created before this feature stay unattributed unless
  staff tag the contact and create a new order.
