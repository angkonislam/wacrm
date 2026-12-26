-- ============================================================
-- 078_order_payments.sql — [CUSTOM — Angkon's fork] Payment
-- Status (roadmap feature #4; see CUSTOM-FEATURES.md registry
-- and src/features/payment-status/README.md)
--
-- Adds a payment ledger (order_payments) so partial/advance
-- payments, COD collection on delivery, and refunds are recorded
-- as history — not just a payment_status flag on the order.
-- orders.amount_paid / orders.paid_at are a cache derived from
-- the ledger by the app; amount due is computed (total - paid).
--
-- Patterns follow migration 075 exactly:
--   * account_id tenancy + is_account_member() RLS (017):
--     viewers read, agents+ write.
--   * composite (order_id, account_id) FK (072) so a payment can
--     never point at another account's order.
--   * explicit grants for the Data API roles (064).
-- Backfill: orders already marked paid/refunded get opening
-- ledger entries so the ledger is the single truth after merge.
-- Legacy 'partial' orders have an unknown collected amount, so
-- no entry is invented for them (staff record the real advance).
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE orders ADD COLUMN IF NOT EXISTS amount_paid NUMERIC(12, 2)
  NOT NULL DEFAULT 0 CHECK (amount_paid >= 0);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

COMMENT ON COLUMN orders.amount_paid IS 'Net collected (payments - refunds), cache derived from order_payments by the app';
COMMENT ON COLUMN orders.paid_at IS 'When the order became fully paid (latest payment date); NULL while anything is due';

-- Composite FK target (072 pattern).
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_id_account
  ON orders(id, account_id);

CREATE TABLE IF NOT EXISTS order_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  order_id UUID NOT NULL,
  kind TEXT NOT NULL DEFAULT 'payment'
    CHECK (kind IN ('payment', 'refund')),
  -- Always positive; direction comes from kind.
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT 'other'
    CHECK (method IN ('cod', 'duitnow', 'bkash', 'bank', 'other')),
  -- DuitNow reference / bKash trxID / bank reference, as typed.
  reference TEXT,
  note TEXT,
  source TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual', 'cod_collection', 'woocommerce')),
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT order_payments_order_same_account
    FOREIGN KEY (order_id, account_id)
    REFERENCES orders(id, account_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_order_payments_order
  ON order_payments(order_id, paid_at);
CREATE INDEX IF NOT EXISTS idx_order_payments_account_paid
  ON order_payments(account_id, paid_at DESC);

ALTER TABLE order_payments ENABLE ROW LEVEL SECURITY;

-- RLS (017 pattern, same as orders): viewer reads, agent+ writes.
DROP POLICY IF EXISTS order_payments_select ON order_payments;
CREATE POLICY order_payments_select ON order_payments FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS order_payments_insert ON order_payments;
CREATE POLICY order_payments_insert ON order_payments FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS order_payments_update ON order_payments;
CREATE POLICY order_payments_update ON order_payments FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS order_payments_delete ON order_payments;
CREATE POLICY order_payments_delete ON order_payments FOR DELETE
  USING (is_account_member(account_id, 'agent'));

-- Explicit Data API grants (064 pattern; RLS still applies).
GRANT SELECT, INSERT, UPDATE, DELETE ON order_payments TO authenticated;
GRANT ALL ON order_payments TO service_role;

-- Opening entries for orders already marked paid (or refunded)
-- before the ledger existed — only where no entry exists yet and
-- the total is positive, so re-running never duplicates.
INSERT INTO order_payments
  (account_id, order_id, kind, amount, method, reference, source, paid_at)
SELECT o.account_id, o.id, 'payment', o.total, o.payment_method,
       'Opening balance (before payment ledger)', 'manual', o.updated_at
FROM orders o
WHERE o.payment_status IN ('paid', 'refunded')
  AND o.total > 0
  AND NOT EXISTS (
    SELECT 1 FROM order_payments p WHERE p.order_id = o.id
  );

INSERT INTO order_payments
  (account_id, order_id, kind, amount, method, reference, source, paid_at)
SELECT o.account_id, o.id, 'refund', o.total, o.payment_method,
       'Opening balance (before payment ledger)', 'manual', o.updated_at
FROM orders o
WHERE o.payment_status = 'refunded'
  AND o.total > 0
  AND NOT EXISTS (
    SELECT 1 FROM order_payments p
    WHERE p.order_id = o.id AND p.kind = 'refund'
  );

-- Refresh the cache from the ledger for backfilled orders.
UPDATE orders o
SET amount_paid = CASE WHEN o.payment_status = 'paid' THEN o.total ELSE 0 END,
    paid_at = CASE WHEN o.payment_status = 'paid' THEN o.updated_at ELSE NULL END
WHERE o.payment_status IN ('paid', 'refunded')
  AND o.amount_paid = 0 AND o.paid_at IS NULL;
