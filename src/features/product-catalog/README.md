# Product Catalog (roadmap #7)

Products with price, SKU, category, image and stock — pick them
straight into an order, get low-stock warnings, and (optionally)
sync the catalog from WooCommerce. Copy-ready product messages
only; **nothing is ever sent to WhatsApp from here.**

Schema: `supabase/migrations/080_product_catalog.sql`
(`products`, `product_stock_movements`, `order_items.product_id`,
`orders.stock_decremented_at/stock_restored_at`).

## How it works

- **Products page** (sidebar → Products): search, category filter,
  Low stock / Out of stock / Archived filters with badges,
  add/edit/archive (deactivate — never hard-deleted from the UI, so
  order history keeps its link), stock **+/- adjustment with a
  reason note**, CSV import/export, and a **copy product message**
  button (name, SKU, price, product/image links — paste into
  WhatsApp manually).
- **CSV**: columns `name, sku, price, compare_at_price, currency,
  stock_quantity, low_stock_threshold, category, image_url,
  product_url, description, is_active`. Import matches by SKU
  (case-insensitive): existing SKU updates, new/no SKU creates.
  Export downloads the same shape, so export → edit → import is a
  roundtrip.
- **Order creation**: "Pick from catalog" search auto-fills name,
  SKU (as variant) and price, and links the item
  (`order_items.product_id`). Name/price stay **snapshots** — later
  catalog price changes never rewrite old orders. Manual free-text
  items still work; renaming a picked item unlinks it.
- **Stock adjustment** keeps the last reason note on the product
  and every change in the `product_stock_movements` ledger
  (adjustment / order_decrement / order_restore / woo_sync /
  csv_import note).

## Stock rules (exact)

- Orders start **pending** and hold **no stock**.
- Stock **decrements the first time an order reaches confirmed**
  (or jumps straight to shipped/delivered, e.g. a Woo order
  arriving completed). Creating an order never decrements.
- **Cancel/return restores** exactly what was decremented (the
  ledger records the actual amount; decrement clamps at 0, so a
  restore never invents stock).
- **Idempotent both ways**: `orders.stock_decremented_at /
  stock_restored_at` flags decide in the UI/webhook, and the
  ledger's unique index `(order_id, product_id, kind)` is the
  database guard — replaying a status save or webhook cannot
  double-decrement or double-restore. Application is atomic via
  the `apply_order_stock` RPC (row locks); manual +/- uses
  `adjust_product_stock`.
- If a stock update fails after the status saved, the UI says so;
  saving the same status again retries safely.

## WooCommerce products (source of truth)

Same signed webhook + secret as order sync (roadmap #2). Add three
more webhooks in WooCommerce (Settings → Advanced → Webhooks),
same delivery URL and secret, topics **Product created**,
**Product updated**, **Product deleted** (also listed in
Settings → WooCommerce setup steps).

- Products upsert deduped on `(account, 'woocommerce', Woo id)`;
  stale out-of-order deliveries are skipped (`date_modified`).
- **Woo stock overwrites CRM stock** for Woo-sourced products
  (changes logged as `woo_sync` movements). Editing a Woo product
  in the CRM is allowed but the next product update overwrites it.
  Unmanaged Woo stock (`manage_stock` off + in stock) keeps the
  CRM count; out-of-stock sets 0.
- Draft/private/trash/deleted products are **archived**
  (`is_active = false`), not deleted.
- **No double count**: order stock movements **skip Woo-sourced
  products entirely** — WooCommerce already reduced its own stock
  when the store order was placed, and its product webhook is the
  stock truth. CRM-only products are never touched by Woo sync.
  Practical consequence: selling a Woo product through a manual
  WhatsApp order does not change CRM stock — adjust it in
  WooCommerce (the product webhook then syncs it back).
- Woo order line items link to synced catalog products by Woo
  product id when they exist (snapshot name/price still stored).
  If products were never synced, items stay unlinked as before.

## Pre-merge behaviour

Migration 080 applies only on merge; PR previews share the live
DB. Until then: Products page shows "will activate after merge",
the order picker hides with a note, order items save without the
catalog link, status saves skip stock, and product webhooks get
503 so WooCommerce retries later. Nothing crashes.

## How to test after merge (dummy data)

1. Products → New product: "Dummy Honey", SKU `DUMMY-1`, price 35,
   stock 10, threshold 3 → appears; copy-message button copies
   name/price.
2. Adjust stock −8 with reason "test" → stock 2, **Low stock**
   badge + filter shows it; last note visible.
3. Orders → New order → pick Dummy Honey (qty 2) → create
   (pending: stock still 2) → open order → **Confirmed** → stock
   0, Out of stock badge. Save confirmed again / move to shipped:
   stock stays 0 (no double decrement).
4. Cancel a second confirmed dummy order → stock restored exactly;
   cancel a pending one → no stock change.
5. CSV: Export, change a price, Import → same SKU updates (no
   duplicate); add a new SKU row → created.
6. Woo (only when Angkon connects a real store): add the three
   product webhooks, edit a store product → appears/updates under
   Products with WooCommerce badge; delete/trash it → archived.

Unit tests: `npx vitest run src/features/product-catalog/logic.test.ts`
(stock state, decrement/restore idempotency sequence, CSV
roundtrip, Woo mapping/dedupe/delete, message format).

## Limitations

- No variants as separate stock rows (variant is free text on the
  order item; Woo variations sync as their parent product).
- Changing an order's items after confirmation does not re-adjust
  stock (items are not editable in the UI today; Woo quantity
  changes after decrement likewise don't re-decrement — Woo stock
  is truth for Woo products anyway).
- Overselling clamps stock at 0 instead of blocking confirmation.
- Product images are URLs only (no upload); currency is per
  product, picking a product switches the order currency to match.
