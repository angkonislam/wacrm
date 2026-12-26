# Payment Status (roadmap #4)

Money tracking for orders: partial/advance payments, COD collection
on delivery, refunds — as a **payment ledger** with history, not
just a status flag. Light bookkeeping only: no payment gateway, no
WhatsApp send, no full accounting.

## How it works

- **Ledger is the truth.** Every collection/refund is a row in
  `order_payments` (migration `078_order_payments.sql`): kind
  (`payment`/`refund`, amount always positive), method
  (COD / DuitNow / bKash / bank / other), reference (DuitNow ref,
  bKash trxID, bank ref), note, date (`paid_at`), and source
  (`manual` / `cod_collection` / `woocommerce`).
- **Derived state.** `amount_due = total − net collected`
  (payments − refunds). Status is derived from the ledger:
  `unpaid` → `partial` (advance paid) → `paid`; a full refund →
  `refunded`. `orders.amount_paid` / `orders.paid_at` /
  `orders.payment_status` are a cache the app refreshes from the
  ledger after every change. The old manual status dropdown in the
  order detail is gone — record money, status follows.
- **Order detail** (Orders page → click an order): total /
  collected / due, record-payment form (kind, amount, method,
  reference, date, note), payment history with delete (correction),
  and a one-tap **"Mark COD collected"** button when COD cash is
  still due. Collection is capped at the amount still due, so an
  advance already recorded is never collected twice.
- **Guards:** amount must be > 0, payments cannot exceed the amount
  due (no overpay), refunds cannot exceed what was collected.
- **Orders list:** payment badge per order — Unpaid / Partially
  paid / Paid / Refunded, plus a distinct **COD due** badge once a
  COD parcel is shipped/delivered and cash is still outstanding
  (before shipping it just reads Unpaid/Partial). Filter chips:
  All / COD to collect / Unpaid / Partial. A totals bar shows
  sales / collected / outstanding for the filtered view.
- **Summary cards** (top of Orders): collected today, collected
  this month (by ledger date; refunds subtract in their period),
  outstanding, and COD in-transit receivable (shipped, not yet
  delivered).
- **Currencies are never mixed.** Every total/summary is grouped
  per currency — MYR and BDT always shown as separate rows.
  Cancelled/returned orders are excluded from sales/outstanding.
- **Backfill (migration 078):** orders already marked paid/refunded
  get opening ledger entries ("Opening balance (before payment
  ledger)") so the ledger is complete from day one. Legacy
  `partial` orders have an unknown collected amount, so no entry is
  invented — staff record the real advance amount once.
- **Pre-merge:** PR previews share the live DB but migration 078
  applies only on merge. Until then the payment section shows
  "will activate after merge", badges fall back to the stored
  `payment_status`, and the rest of Orders keeps working. The
  WooCommerce webhook likewise skips ledger work until the table
  exists.

## WooCommerce source-of-truth rule

WooCommerce is the truth for a synced order's _store_ payment
state; the CRM ledger is the truth for money actually collected.
A Woo update **never deletes or rewrites ledger entries**
(`reconcileWooPayment` in `logic.ts`, applied in
`src/features/woocommerce-sync/sync.ts`):

| Woo says | Ledger result                                                                                                                                                                                         |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| paid     | One auto entry (`source: woocommerce`, dated by the store's `date_paid`) topping the ledger up to the order total — only the amount still due, so a manual advance is not duplicated. Replay = no-op. |
| refunded | One auto refund entry for the net collected amount. Replay = no-op.                                                                                                                                   |
| unpaid   | **Ledger wins.** Advance/COD collected in the CRM is kept; `payment_status` stays derived from the ledger and is never clobbered back to unpaid. `cod_amount` becomes the amount still due.           |

## Files

- `src/features/payment-status/logic.ts` — pure math: net/due,
  derived status/paid_at, guards, COD collection, badges/filters,
  per-currency totals + summary, Woo reconcile, missing-table guard.
- `src/features/payment-status/logic.test.ts` — unit tests.
- `supabase/migrations/078_order_payments.sql` — `order_payments`
  table + RLS (viewer read, agent+ write, same as orders),
  `orders.amount_paid`/`paid_at`, opening-balance backfill.
- UI lives in `src/features/order-management/orders-page.tsx`
  (marked `[CUSTOM EDIT] Payment Status`), Woo wiring in
  `src/features/woocommerce-sync/{logic,sync}.ts`, strings in the
  `Payment` i18n namespace (en/ko/pt/es).

## How to test

Unit: `npx vitest run src/features/payment-status/logic.test.ts`
(due/partial/overpay guard, COD collect cap, refund, currency-
separated totals, Woo reconcile, pre-merge guard).

After merge (migration auto-applies) with a dummy order:

1. Create a dummy COD order (e.g. BDT 1,000). Badge: Unpaid.
2. Open it → record advance 200 via bKash with a dummy trxID.
   Badge: Partially paid, due 800, history shows +200.
3. Try recording 900 → blocked (more than due). Record a refund
   of 50 → collected 150, due 850. Delete the refund entry →
   back to 200/800.
4. Mark shipped → badge becomes COD due; "COD to collect" chip
   lists it; summary COD-in-transit shows 800.
5. Mark delivered → tap "Mark COD collected (800)" → Paid,
   due 0, history shows the COD collection entry.
6. Record a full refund → Refunded. Check the totals bar and
   summary cards; repeat with an MYR order and confirm MYR/BDT
   totals stay separate.
7. WooCommerce (only when a real store is connected, with
   Angkon's go-ahead): a paid store order arrives Paid with a
   WooCommerce ledger entry; marking COD collected in the CRM is
   not undone by later store updates.

## Limitations

- No payment gateway — ledger records money, it does not collect it.
- Legacy partial orders: the advance amount must be recorded once by staff.
