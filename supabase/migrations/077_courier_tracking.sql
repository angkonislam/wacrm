-- ============================================================
-- 077_courier_tracking.sql — [CUSTOM — Angkon's fork]
-- Courier Tracking (roadmap feature #3; see CUSTOM-FEATURES.md
-- registry and src/features/courier-tracking/README.md)
--
-- orders gains courier fields so a shipped COD parcel can be
-- tracked from the Orders page: which courier, the tracking
-- number, a customer-facing tracking URL (auto-built from a
-- preset where the pattern is publicly known, otherwise pasted
-- manually), and shipped/delivered timestamps for in-transit
-- and overdue (>5 days) views.
--
-- No courier API keys and no external calls: this is manual,
-- pluggable tracking info only. RLS already covers orders
-- (migration 075) — new columns inherit those policies.
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE orders ADD COLUMN IF NOT EXISTS courier_name TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_number TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_url TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipped_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;

COMMENT ON COLUMN orders.courier_name IS 'Courier display name (preset or free text), e.g. J&T Express, Pathao';
COMMENT ON COLUMN orders.tracking_number IS 'Courier tracking / consignment number as printed on the label';
COMMENT ON COLUMN orders.tracking_url IS 'Customer-facing tracking link (auto-built from preset or pasted manually)';
COMMENT ON COLUMN orders.shipped_at IS 'When the order was first marked shipped (set by the app)';
COMMENT ON COLUMN orders.delivered_at IS 'When the order was marked delivered (set by the app)';

-- In-transit list: shipped but not yet delivered, oldest first
-- (overdue parcels surface at the top).
CREATE INDEX IF NOT EXISTS idx_orders_account_in_transit
  ON orders(account_id, shipped_at)
  WHERE status = 'shipped' AND delivered_at IS NULL;

-- Search by tracking number within an account.
CREATE INDEX IF NOT EXISTS idx_orders_account_tracking
  ON orders(account_id, tracking_number)
  WHERE tracking_number IS NOT NULL;
