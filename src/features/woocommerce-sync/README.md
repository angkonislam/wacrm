# WooCommerce Sync — [CUSTOM — Angkon's fork] roadmap feature #2

Store orders flow into the CRM automatically. When a customer orders
on the WooCommerce store (e.g. miyardokan.com), WooCommerce sends a
signed webhook; the CRM creates/updates the matching order in
**Orders** (roadmap #1) with customer, items, totals, COD and
status — no manual entry.

**No WhatsApp message is sent by this feature.** WhatsApp is not
connected yet; once a number + approved templates exist, an order
confirmation hook can be added in `sync.ts` after a successful
create (it is the single place every synced order passes through).

## How it works

```
WooCommerce store
  order.created / order.updated webhook (HMAC-SHA256 signed)
        |
        v
POST /api/woocommerce/webhook/<accountId>
  1. load integration row (service role) -> disabled/missing = reject
  2. decrypt secret (AES-256-GCM, ENCRYPTION_KEY), verify signature
     over the RAW body, timing-safe compare
  3. ping -> record last event, 200
  4. map payload (logic.ts) -> CRM order fields
  5. upsert contact by normalized phone (same dedupe as WhatsApp)
  6. upsert order by (account, external_source, external_id)
     - replay/duplicate deliveries update, never duplicate
     - stale out-of-order deliveries (older date_modified) skipped
     - items are replaced wholesale on update
  7. record last_event_at / last_order_synced_at, 200
```

Files:

| File                                                   | Role                                                                                                                                     |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `supabase/migrations/076_woocommerce_sync.sql`         | `orders.external_*` + unique dedupe index; `woocommerce_integrations` table (RLS admin+, secret column never granted to `authenticated`) |
| `src/features/woocommerce-sync/logic.ts`               | Pure payload mapping (status/payment/totals), ping/topic/stale/missing-table helpers                                                     |
| `src/features/woocommerce-sync/signature.ts`           | Server-only HMAC verify + secret generation                                                                                              |
| `src/features/woocommerce-sync/sync.ts`                | Server-only DB upsert (contact + order + items), account-scoped                                                                          |
| `src/features/woocommerce-sync/settings-panel.tsx`     | Connections → WooCommerce UI (owner/admin)                                                                                                  |
| `src/app/api/woocommerce/settings/route.ts`            | Admin API: status, generate/regenerate secret, enable/disable, store URL                                                                 |
| `src/app/api/woocommerce/webhook/[accountId]/route.ts` | Signed webhook receiver                                                                                                                  |
| `src/features/woocommerce-sync/logic.test.ts`          | Mapping + signature unit tests                                                                                                           |

Mapping notes:

- Status: pending/on-hold → `pending`, processing → `confirmed`,
  completed → `delivered`, cancelled/failed → `cancelled`,
  refunded → `returned`.
- Payment: `cod` → COD (amount = total while unpaid), DuitNow/bKash/
  bank transfer recognized, others → `other`. `date_paid` (or online
  payment reaching processing/completed) → `paid`; refunded →
  `refunded`.
- Money: CRM total always equals WooCommerce `total`
  (subtotal derived as total − shipping + discount so the DB money
  identity holds even when the store adds tax/fees).
- The order `note` carries `WooCommerce order #<number>`, store URL
  and the customer note. For synced orders the note is managed by
  sync — staff notes added in the CRM will be overwritten on the
  next store update.
- WooCommerce is the source of truth for synced orders: status and
  totals follow the store even if staff changed them in the CRM.

## Security

- Secret is generated server-side (`wcs_` + 32 random bytes),
  stored **encrypted** with the same AES-256-GCM helper/ENCRYPTION_KEY
  as WhatsApp tokens, shown to the admin **exactly once**, and the
  ciphertext column is not granted to the `authenticated` role.
- Every delivery must carry a valid `x-wc-webhook-signature`
  (HMAC-SHA256 of the raw body, base64, timing-safe compare) or it
  is rejected 401 before any parsing/writes.
- Settings API (now behind Connections → WooCommerce) requires owner/admin (`requireRole('admin')`);
  webhook writes use the service role with every query scoped by
  `account_id` (the path accountId only selects which secret to
  verify against).
- Regenerating the secret invalidates the old one immediately —
  update both WooCommerce webhooks right away.
- Body capped at 1 MB. Unknown topics are acked (200) after
  signature verification so WooCommerce stops retrying them.

## Connect a store (after merge — needs Angkon's go-ahead)

1. CRM → **Connections → WooCommerce** → **Generate secret**. Copy the
   secret (shown once) and the webhook delivery URL
   (`https://crm.miyardokan.com/api/woocommerce/webhook/<accountId>`).
2. WordPress admin → **WooCommerce → Settings → Advanced →
   Webhooks → Add webhook**:
   - Name: `CRM order created`, Status: **Active**,
     Topic: **Order created**
   - Delivery URL: the URL from step 1
   - Secret: the generated secret
   - API version: **WP REST API Integration v3**
   - Save. WooCommerce sends a ping; CRM status should switch to
     **Connected** with a recent "Last event".
3. Add a **second** webhook identically, Topic: **Order updated**,
   same URL + secret.
4. Test: place a dummy COD order in the store → it appears in CRM
   **Orders** within seconds with a WooCommerce badge, correct
   items/total/COD, and a contact created/matched by phone. Change
   the order status in WooCommerce (e.g. Processing → Completed) →
   the CRM order follows. Delete/cancel the dummy order afterwards.
5. If nothing arrives: WooCommerce → Settings → Advanced →
   Webhooks shows delivery logs per webhook (response code/body);
   CRM Connections → WooCommerce shows last event/order times. A 401
   means the secret in WooCommerce doesn't match the CRM.

## Preview caveat

PR previews share the live DB, but migration 076 applies only on
merge to `main`. Until then Connections → WooCommerce shows a friendly
"activates after merge" state and the webhook endpoint answers 503
(so WooCommerce would retry rather than drop). Do not connect a
real store to a preview URL.

## Limitations / later hooks

- One store per account (one integration row). Multi-store would
  need a store dimension on the integration + external identity.
- No product/catalog sync (roadmap #7), no stock, no refunds beyond
  status mapping, no order push back to WooCommerce.
- Confirmation WhatsApp message: hook after create in `sync.ts`
  once WhatsApp + templates are connected.
- Courier fields arrive with roadmap #3; payment detail with #4.

## Tests

```bash
npx vitest run src/features/woocommerce-sync/logic.test.ts
npm run lint && npm run typecheck && npm run build
```
