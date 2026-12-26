-- ============================================================
-- 080_product_catalog.sql — [CUSTOM — Angkon's fork] Product
-- Catalog (roadmap feature #7; see CUSTOM-FEATURES.md registry
-- and src/features/product-catalog/README.md)
--
-- 1. `products`: account-scoped catalog (manual + WooCommerce).
--    external_source/external_id dedupe Woo products exactly like
--    orders (076). Woo-sourced stock is owned by WooCommerce:
--    product webhooks overwrite stock_quantity, and order stock
--    movements below SKIP Woo-sourced products so a Woo order is
--    never double-counted (Woo already reduced its own stock).
-- 2. `order_items.product_id` (nullable): catalog link, while
--    product_name/unit_price stay snapshots. Manual free-text
--    items keep product_id NULL.
-- 3. `product_stock_movements`: append-only ledger. The partial
--    unique index (order_id, product_id, kind) is the idempotency
--    guard — an order can decrement (and later restore) a given
--    product at most once, however often a status save/webhook
--    replays. Restore uses the ACTUAL decremented amount from the
--    ledger (decrement clamps at 0, so restore never invents stock).
-- 4. RPCs apply stock atomically (row locks): adjust_product_stock
--    for manual +/-, apply_order_stock for confirm/cancel/return.
--    SECURITY INVOKER — RLS decides (viewer read, agent+ write,
--    017/075 pattern); the Woo webhook calls as service_role.
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  sku TEXT,
  price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  compare_at_price NUMERIC(12, 2) CHECK (compare_at_price IS NULL OR compare_at_price >= 0),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  low_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
  category TEXT,
  image_url TEXT,
  product_url TEXT,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  external_source TEXT,
  external_id TEXT,
  external_updated_at TIMESTAMPTZ,
  last_stock_adjustment_note TEXT,
  last_stock_adjusted_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_account_external
  ON products(account_id, external_source, external_id)
  WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_id_account
  ON products(id, account_id);
CREATE INDEX IF NOT EXISTS idx_products_account_active_name
  ON products(account_id, is_active, name);
CREATE INDEX IF NOT EXISTS idx_products_account_category
  ON products(account_id, category) WHERE category IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_products_account_sku
  ON products(account_id, lower(sku)) WHERE sku IS NOT NULL;

ALTER TABLE order_items ADD COLUMN IF NOT EXISTS product_id UUID;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_product_fk') THEN
    ALTER TABLE order_items ADD CONSTRAINT order_items_product_fk
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_order_items_product
  ON order_items(product_id) WHERE product_id IS NOT NULL;

-- Stock flags on the order: set by apply_order_stock, shown in UI,
-- and the client-side idempotency check before calling the RPC.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_decremented_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_restored_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS product_stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('adjustment', 'order_decrement', 'order_restore', 'woo_sync', 'csv_import')),
  delta INTEGER NOT NULL,
  quantity_after INTEGER NOT NULL CHECK (quantity_after >= 0),
  note TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotency: one decrement + one restore per (order, product).
CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_movements_order_product_kind
  ON product_stock_movements(order_id, product_id, kind)
  WHERE order_id IS NOT NULL AND kind IN ('order_decrement', 'order_restore');
CREATE INDEX IF NOT EXISTS idx_stock_movements_product_created
  ON product_stock_movements(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_account_created
  ON product_stock_movements(account_id, created_at DESC);

ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_stock_movements ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON products;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS products_select ON products;
CREATE POLICY products_select ON products FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS products_insert ON products;
CREATE POLICY products_insert ON products FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS products_update ON products;
CREATE POLICY products_update ON products FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS products_delete ON products;
CREATE POLICY products_delete ON products FOR DELETE
  USING (is_account_member(account_id, 'agent'));

-- Ledger is append-only for staff: read + insert, no update/delete.
DROP POLICY IF EXISTS stock_movements_select ON product_stock_movements;
CREATE POLICY stock_movements_select ON product_stock_movements FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS stock_movements_insert ON product_stock_movements;
CREATE POLICY stock_movements_insert ON product_stock_movements FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

GRANT SELECT, INSERT, UPDATE, DELETE ON products TO authenticated;
GRANT SELECT, INSERT ON product_stock_movements TO authenticated;
GRANT ALL ON products, product_stock_movements TO service_role;

-- Manual +/- adjustment: atomic, clamps at 0, records the ACTUAL
-- delta + reason note in the ledger and on the product row.
CREATE OR REPLACE FUNCTION adjust_product_stock(
  p_product_id UUID,
  p_delta INTEGER,
  p_note TEXT DEFAULT NULL
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_product products%ROWTYPE;
  v_new INTEGER;
  v_actual INTEGER;
BEGIN
  SELECT * INTO v_product FROM products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  v_new := GREATEST(0, v_product.stock_quantity + COALESCE(p_delta, 0));
  v_actual := v_new - v_product.stock_quantity;
  UPDATE products
     SET stock_quantity = v_new,
         last_stock_adjustment_note = NULLIF(trim(COALESCE(p_note, '')), ''),
         last_stock_adjusted_at = NOW()
   WHERE id = p_product_id;
  IF v_actual <> 0 THEN
    INSERT INTO product_stock_movements
      (account_id, product_id, kind, delta, quantity_after, note, created_by)
    VALUES
      (v_product.account_id, p_product_id, 'adjustment', v_actual, v_new,
       NULLIF(trim(COALESCE(p_note, '')), ''), auth.uid());
  END IF;
  RETURN v_new;
END;
$$;

-- Order stock: 'decrement' when an order first reaches confirmed
-- (or beyond), 'restore' on cancel/return. Skips Woo-sourced
-- products (Woo owns their stock — see header). Returns how many
-- product movements were newly applied (0 on replay = idempotent).
CREATE OR REPLACE FUNCTION apply_order_stock(
  p_order_id UUID,
  p_action TEXT
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_row RECORD;
  v_stock INTEGER;
  v_new INTEGER;
  v_delta INTEGER;
  v_movement UUID;
  v_applied INTEGER := 0;
BEGIN
  IF p_action NOT IN ('decrement', 'restore') THEN
    RAISE EXCEPTION 'invalid stock action: %', p_action;
  END IF;
  SELECT account_id INTO v_account FROM orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  FOR v_row IN
    SELECT oi.product_id, SUM(oi.quantity)::INTEGER AS qty
      FROM order_items oi
      JOIN products p
        ON p.id = oi.product_id
       AND p.account_id = v_account
       AND p.external_source IS DISTINCT FROM 'woocommerce'
     WHERE oi.order_id = p_order_id AND oi.product_id IS NOT NULL
     GROUP BY oi.product_id
     ORDER BY oi.product_id
  LOOP
    SELECT stock_quantity INTO v_stock
      FROM products WHERE id = v_row.product_id FOR UPDATE;

    IF p_action = 'decrement' THEN
      v_new := GREATEST(0, v_stock - v_row.qty);
      v_delta := v_new - v_stock; -- actual (clamped), <= 0
    ELSE
      -- Restore exactly what the decrement took (ledger truth);
      -- no decrement movement = nothing was taken, nothing to give.
      SELECT -delta INTO v_delta
        FROM product_stock_movements
       WHERE order_id = p_order_id
         AND product_id = v_row.product_id
         AND kind = 'order_decrement';
      IF NOT FOUND OR v_delta IS NULL OR v_delta = 0 THEN
        CONTINUE;
      END IF;
      v_new := v_stock + v_delta;
    END IF;

    INSERT INTO product_stock_movements
      (account_id, product_id, order_id, kind, delta, quantity_after, note, created_by)
    VALUES
      (v_account, v_row.product_id, p_order_id,
       CASE WHEN p_action = 'decrement' THEN 'order_decrement' ELSE 'order_restore' END,
       v_delta, v_new,
       CASE WHEN p_action = 'decrement' THEN 'Order confirmed' ELSE 'Order cancelled/returned' END,
       auth.uid())
    ON CONFLICT (order_id, product_id, kind)
      WHERE order_id IS NOT NULL AND kind IN ('order_decrement', 'order_restore')
      DO NOTHING
    RETURNING id INTO v_movement;

    IF v_movement IS NOT NULL THEN
      UPDATE products SET stock_quantity = v_new WHERE id = v_row.product_id;
      v_applied := v_applied + 1;
      v_movement := NULL;
    END IF;
  END LOOP;

  IF p_action = 'decrement' THEN
    UPDATE orders SET stock_decremented_at = COALESCE(stock_decremented_at, NOW())
     WHERE id = p_order_id;
  ELSE
    UPDATE orders SET stock_restored_at = COALESCE(stock_restored_at, NOW())
     WHERE id = p_order_id AND stock_decremented_at IS NOT NULL;
  END IF;
  RETURN v_applied;
END;
$$;

GRANT EXECUTE ON FUNCTION adjust_product_stock(UUID, INTEGER, TEXT)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION apply_order_stock(UUID, TEXT)
  TO authenticated, service_role;
