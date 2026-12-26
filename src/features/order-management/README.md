<!-- [CUSTOM — Angkon's fork] -->

# Order Management (roadmap feature #1)

Orders taken in WhatsApp chat (or manually) live next to the customer
in the CRM: items, totals, COD amount, payment method/status, and a
status flow. Built 2026-12-26 as the first of Angkon's 9-feature
roadmap (see CUSTOM-FEATURES.md registry row 7).

## How it works

- **Schema** — `supabase/migrations/075_orders.sql`: `orders` +
  `order_items`, account-scoped. RLS follows migration 017
  (viewer reads, agent+ writes); composite `(contact_id, account_id)`
  / `(conversation_id, account_id)` FKs follow migration 072, so an
  order can never point at another account's contact. Deleting a
  contact sets `contact_id` NULL — order history survives via the
  `customer_name/phone/address` snapshot fields.
- **Order numbers** — DB sequence default: `ORD-000001`, unique per
  account, race-safe (no client-side counting).
- **Money** — `numeric(12,2)`; DB CHECK enforces
  `total = subtotal + delivery_charge - discount` and
  `line_total = quantity * unit_price`. `logic.ts` computes the same
  identity client-side (discount capped so total never goes below 0).
  Currency defaults to the account default (MYR/BDT included) and is
  selectable per order; formatting via `src/lib/currency.ts`.
- **Status flow** — `pending → confirmed → shipped → delivered`,
  cancel before delivery, return after shipping/delivery;
  cancelled/returned are terminal (`logic.ts` `canTransition`).
  Cancel/return ask for confirmation in the UI.
- **UI** — `orders-page.tsx`: list with search (order no/name/phone),
  status filter chips with counts, newest first; create dialog (pick
  existing contact or enter name+phone to create one, item rows,
  auto totals, COD defaults to total); detail sheet (items, totals,
  address/note editing, payment-status change, status buttons).
  Viewer role is read-only (create/status controls hidden; RLS also
  blocks writes).
- **Entry points** — sidebar "Orders"; Contacts row menu "Create
  order"; Inbox contact panel "Create order" button. Both deep-link
  to `/orders?contact=<id>` with the customer preselected.

## Preview caveat (important)

PR previews share the **live** Supabase database, but migration 075
only applies when this PR merges to `main` (GitHub Actions). So on
the preview the orders tables do not exist yet and the page shows
"Orders will activate after merge" instead of crashing
(`isMissingOrdersTable` in `logic.ts`). The same guard protects the
live site during the deploy window. **Do not try to create orders
from the preview.**

## How later roadmap features plug in

- **#2 WooCommerce sync** — `source = 'woocommerce'` already exists;
  sync inserts orders + items and upserts the contact by phone.
- **#3 Courier tracking** — new migration adds courier name /
  tracking number / tracking status columns to `orders`.
- **#4 Payment status** — `payment_method` (cod/duitnow/bkash/bank/
  other) + `payment_status` (unpaid/partial/paid/refunded) already
  stored and editable; #4 can add proof/partial-amount tracking.
- **#8 Customer history** — orders are indexed by `contact_id`;
  per-customer count/total queries need no schema change.

## How to test

- Unit: `npx vitest run src/features/order-management/logic.test.ts`
  (totals, transitions, order numbers, missing-table detection).
- After merge + migration (live, dummy data): create a dummy
  contact → Orders → New order → add 2 items, delivery charge,
  discount → check total + COD default → create → open the order →
  move pending → confirmed → shipped → delivered → set payment
  status paid. Also try Contacts row → Create order and Inbox
  contact panel → Create order. No WhatsApp send is involved.

## Limitations

- Editing items after confirm does not re-adjust stock (see product-catalog).
- Summary/list windows are capped for performance (see payment-status/customer-history).
