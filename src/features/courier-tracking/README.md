# Courier Tracking (roadmap #3) — [CUSTOM — Angkon's fork]

Manual, pluggable courier tracking on CRM orders for Malaysia +
Bangladesh COD. **No courier API keys, no external calls, no
WhatsApp send** — staff enter the courier + tracking number, the
CRM builds the customer tracking link where the pattern is known,
and the customer message is copy-paste ready.

## How it works

- Schema: `supabase/migrations/077_courier_tracking.sql` adds
  `courier_name`, `tracking_number`, `tracking_url`, `shipped_at`,
  `delivered_at` to `orders` (RLS already covers the table), plus
  in-transit and tracking-number indexes.
- Logic: `logic.ts` — presets, `buildTrackingUrl`, `daysInTransit`,
  `isInTransit`, `isOverdue` (> 5 days shipped, not delivered),
  `trackingMessage`, `isMissingCourierColumn`. Pure, unit-tested.
- UI: integrated into the Orders page detail sheet + list
  (`src/features/order-management/orders-page.tsx`, marked edits):
  - Detail sheet "Courier tracking" section: preset select
    (Malaysia / Bangladesh groups) + free-text courier name,
    tracking number, tracking URL auto-filled from the preset
    (always editable), Save, copy tracking link, open tracking
    page, copy customer message, shipped/delivered timestamps.
  - Marking an order **shipped** stamps `shipped_at` (if empty);
    **delivered** stamps `delivered_at`.
  - List: tracking number under the customer (included in search),
    an **In transit** filter chip with count, days-in-transit
    badge, red highlight when overdue (> 5 days).
- Pre-merge safety: previews share the live DB but migration 077
  applies only on merge. The page detects the missing columns,
  shows "activates after merge" in the courier section, and status
  changes retry without the courier fields — nothing crashes.

## Presets

Deep-link URL is auto-built **only** where the pattern is publicly
known/stable; otherwise the URL field is manual (paste the link
from the courier SMS/panel) and "Open tracking page" goes to the
official page where the customer pastes the number. Guessing a
deep link would send customers to broken pages.

| Country | Courier       | Auto tracking URL                                                           | Official tracking page                   |
| ------- | ------------- | --------------------------------------------------------------------------- | ---------------------------------------- |
| MY      | J&T Express   | — (needs waybill + phone digits)                                            | jtexpress.my/tracking                    |
| MY      | Pos Laju      | —                                                                           | tracking.pos.com.my/tracking             |
| MY      | Ninja Van     | ninjavan.co/en-my/tracking?id={tracking}                                    | same                                     |
| MY      | DHL eCommerce | ecommerceportal.dhl.com/track/?ref={tracking}                               | same                                     |
| MY      | City-Link     | —                                                                           | citylinkexpress.com/track-your-shipment/ |
| MY      | GDex          | —                                                                           | gdexpress.com/tracking                   |
| BD      | Pathao        | merchant.pathao.com/tracking?consignment_id={tracking} (may also ask phone) | same                                     |
| BD      | Steadfast     | — (SMS link is an opaque /tl/ token — paste it manually)                    | steadfast.com.bd/tracking                |
| BD      | RedX          | — (no documented public page)                                               | —                                        |
| BD      | eCourier      | —                                                                           | ecourier.com.bd/tracking                 |
| BD      | Sundarban     | —                                                                           | —                                        |

Any other courier: pick "Other / custom" and type the name; paste
the tracking URL manually if you have one.

## How to test after merge

1. Merge the PR (migration 077 auto-applies; site auto-deploys).
2. Orders → create a dummy order (dummy contact) → Confirm.
3. Open the order → Courier tracking: pick **Pathao**, enter a
   dummy tracking number → URL auto-fills → Save.
4. Mark **Shipped** → `shipped_at` shows in the section; the list
   shows the tracking number + "0d in transit" badge.
5. Click the **In transit** chip → the order is listed; search the
   tracking number → found.
6. **Copy customer message** → paste somewhere → contains order
   no, courier, tracking number and link. **Copy tracking link**
   and **Open tracking page** work too.
7. Mark **Delivered** → delivered timestamp shows; order leaves
   the In transit filter.
8. Overdue check (optional): an order shipped > 5 days ago shows
   red in the list.

Unit tests: `npx vitest run src/features/courier-tracking`

## Future API hook (not built yet)

When real courier accounts/keys exist, a provider layer can plug
in beside `logic.ts` (e.g. `providers/pathao.ts`) to create
consignments and pull status via courier API/webhook, writing the
same columns. Nothing here depends on that: presets, URL building
and the message template stay as the manual fallback. WhatsApp
sending of the tracking message is a separate, later step (needs
WhatsApp connected + an approved template).

## Limitations

- Manual entry only — no courier API, no automatic status updates.
- Auto tracking links only for verified patterns (Ninja Van, DHL eCommerce, Pathao); others are manual paste.
