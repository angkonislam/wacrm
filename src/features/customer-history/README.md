# Customer History (roadmap #8)

<!-- [CUSTOM — Angkon's fork] -->

Who is this customer, what have they bought, what do they still owe,
and should we message them again? Customer History answers that next
to the customer — in the Contacts list, the contact detail view, and
the Inbox contact panel — **computed from data that already exists**.
No migration, no new tables, no WhatsApp send.

## Where it shows

- **Contacts page**
  - Segment badges in the new **Customer** column (a contact can have
    several badges at once).
  - **Segment filter** next to the marketing opt-in filter. It is
    account-wide, not just the visible page, so: filter by segment →
    tick "select all on page" → **Message selected** sends that
    segment into the existing manual-select broadcast wizard
    (opted-out contacts are still excluded from marketing sends by
    roadmap #6).
  - **Customer stats** box: repeat rate + top 5 customers by
    delivered spend **per currency** (MYR and BDT lists are always
    separate).
  - Row menu → **Customer history** opens the history sheet.
- **Contact detail view** (click a contact) → new **History** tab.
- **Inbox contact panel** → Customer history block with segment
  badges, order count, spent/due per currency, and **View history**.
- **Orders page** → **Order again** button in the order detail, plus
  deep links `/orders?order=<id>` (open detail) and
  `/orders?repeat=<id>` (open prefilled create form) used by the
  timeline.

## The history view

- Segment badges + marketing opt-in badge (#6) + tags.
- Counts: total / delivered / in-progress (pending+confirmed+
  shipped) / cancelled / returned, and **return rate** =
  returned ÷ (delivered + returned).
- Money **per currency, never mixed**: total spent (delivered order
  totals), collected (net of the #4 payment ledger — payments minus
  refunds; a legacy "paid" order with no ledger entries counts as
  collected), and due (still owed on orders that are not
  cancelled/returned).
- First order, last order, last interaction (latest of last order,
  last note, last conversation message/update).
- **Timeline**: orders (status, payment status, courier/tracking,
  items), payments/refunds, and contact notes merged newest-first.
  Clicking an order number opens it in Orders; **Order again**
  duplicates it (below).

## Segments (exact definitions)

Thresholds live in one place: `src/features/customer-history/logic.ts`
(`VIP_THRESHOLDS`, `RISKY_MIN_ORDERS`, `RISKY_BAD_RATE`,
`INACTIVE_DAYS`, …). Change them there; tests cover the boundaries.

| Segment          | Definition                                                                                                                                                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **New**          | 0 or 1 orders in total                                                                                                                                                                                                        |
| **Repeat buyer** | 2 or more **delivered** orders                                                                                                                                                                                                |
| **VIP**          | Delivered spend in **one** currency reaches its threshold: **RM500 (MYR)** or **৳10,000 (BDT)**; other currencies use 500 in their own units. Spend in two currencies never adds up, and pending/cancelled orders don't count |
| **Risky**        | At least **3 orders** AND (cancelled + returned) is **40% or more** of them — so a single return is never "risky"                                                                                                             |
| **Inactive**     | Has ordered before, but the last order is **60+ days** old                                                                                                                                                                    |

Segments stack: a customer can be Repeat + VIP + Inactive at the
same time. Note the gap by design: 2 orders with only 1 delivered
is neither New nor Repeat buyer.

**Repeat rate** (Contacts stats) = repeat buyers ÷ customers with at
least one order, inside the loaded window below.

## Order again

Copies the customer, items (including catalog product links, #7),
delivery charge and discount into the new-order form. It deliberately
does **not** copy status, payment method/status, courier/tracking,
COD amount or the old note — the new order starts pending/unpaid,
COD follows its own total, and stock only moves when the new order
is confirmed (#7 rule). Nothing is saved until staff press Create.

## Data loading (no N+1)

- Contacts list badges: **one** orders query for all visible
  contacts + chunked payment queries.
- Segment filter / stats: account window of the **latest 2,000
  orders** + **5,000 payment entries** (same style of cap as the
  Orders page's 500 and the payment summary). "New" also scans the
  latest 5,000 contact ids to find zero-order contacts. Segment
  matches are capped at 1,000 contacts.
- One customer's history: their latest **200 orders** (+ items),
  payments, 100 notes, tags, last conversation times.
- If the orders table does not exist yet (pre-merge preview sharing
  the live DB before #1's migration — no longer the case on live),
  the UI shows "will activate after merge" instead of crashing.
  Missing payment ledger falls back to legacy payment status.

## How to test (dummy data, after merge)

1. Contacts → create dummy contacts **Dummy Repeat**, **Dummy VIP**,
   **Dummy Risky**, **Dummy New**.
2. Orders: give Dummy Repeat 2 delivered orders; Dummy VIP one
   delivered RM600 order (or ৳12,000 BDT); Dummy Risky 5 orders with
   2 cancelled/returned; leave Dummy New with no orders.
3. Contacts: check badges (Repeat / VIP / Risky / New), filter by
   each segment, tick select-all → **Message selected** opens the
   wizard with exactly those contacts (don't send — WhatsApp is not
   connected).
4. Open Dummy VIP → History tab: spent/collected/due per currency,
   timeline order → click order number (opens in Orders) →
   **Order again** (form prefilled, unpaid, no courier) → create →
   new pending order exists, old order unchanged.
5. Add a note to a contact and record a partial payment on an order;
   both appear in the timeline in date order.
6. Contacts stats box: repeat rate and top customers update; an MYR
   and a BDT customer appear in separate lists.
7. Inbox: open a conversation with a dummy customer → panel shows
   badges + spent/due → View history opens the same sheet.
8. Inactive: an order dated 60+ days ago (or temporarily trust the
   unit tests — boundary is covered there).

Unit tests: `npx vitest run src/features/customer-history/logic.test.ts`

## Limitations

- Account-wide numbers (segments, stats, top customers) use the
  latest-2,000-orders window; a customer whose orders all fall
  outside it looks "New". Fine at current scale; revisit with a DB
  aggregate/RPC if order volume grows past the window.
- Segment filter matches are capped at 1,000 contacts, and the
  "New" scan at the latest 5,000 contacts.
- Spent counts delivered orders only; a delivered-but-unpaid order
  shows in both spent and due until collected.
- VIP thresholds are constants in code, not a Settings screen yet.
- No WhatsApp/Meta connection is used or needed; nothing here sends
  messages.
