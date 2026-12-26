-- ============================================================
-- 075_orders.sql — [CUSTOM — Angkon's fork] Order Management
-- (roadmap feature #1; see CUSTOM-FEATURES.md registry row 7 and
-- src/features/order-management/README.md)
--
-- Adds account-scoped `orders` + `order_items` so orders taken in
-- WhatsApp chat (or later: WooCommerce sync #2, courier tracking
-- #3, payment status #4) live next to the customer in the CRM.
-- `source` already distinguishes manual / whatsapp / woocommerce /
-- website so the WooCommerce sync can plug in without a schema
-- change; courier fields arrive with their own later migration.
--
-- Patterns follow existing migrations exactly:
--   * account_id tenancy + is_account_member() RLS (017):
--     viewers read, agents+ write (operational data, like contacts).
--   * composite (id, account_id) foreign keys (072) so an order can
--     never point at another account's contact/conversation.
--   * explicit grants for the Data API roles (064).
-- Idempotent — safe to run multiple times.
-- ============================================================

-- Human-readable order numbers: ORD-000001, ORD-000002, ...
-- A single global sequence is race-safe; uniqueness is enforced
-- per account by the unique index below.
CREATE SEQUENCE IF NOT EXISTS orders_order_number_seq;

CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Nullable + SET NULL: deleting a contact must not erase order
  -- history; the customer_* snapshot fields below keep the record.
  contact_id UUID,
  conversation_id UUID,
  order_number TEXT NOT NULL DEFAULT ('ORD-' || LPAD(nextval('orders_order_number_seq')::TEXT, 6, '0')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'shipped', 'delivered', 'cancelled', 'returned')),
  source TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual', 'whatsapp', 'woocommerce', 'website')),
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  delivery_charge NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (delivery_charge >= 0),
  discount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  cod_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (cod_amount >= 0),
  payment_method TEXT NOT NULL DEFAULT 'cod'
    CHECK (payment_method IN ('cod', 'duitnow', 'bkash', 'bank', 'other')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'partial', 'paid', 'refunded')),
  -- Snapshot of the customer at order time (survives contact edits).
  customer_name TEXT,
  customer_phone TEXT,
  customer_address TEXT,
  note TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (total = subtotal + delivery_charge - discount)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_account_number
  ON orders(account_id, order_number);
CREATE INDEX IF NOT EXISTS idx_orders_account_status_created
  ON orders(account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_account_created
  ON orders(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_contact
  ON orders(contact_id) WHERE contact_id IS NOT NULL;

-- Same-account links (072 pattern): composite FKs need a unique
-- (id, account_id) index on the referenced table.
CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_id_account
  ON conversations(id, account_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_contact_same_account') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_contact_same_account
      FOREIGN KEY (contact_id, account_id)
      REFERENCES contacts(id, account_id) ON DELETE SET NULL (contact_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_conversation_same_account') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_conversation_same_account
      FOREIGN KEY (conversation_id, account_id)
      REFERENCES conversations(id, account_id) ON DELETE SET NULL (conversation_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_name TEXT NOT NULL,
  variant TEXT,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  line_total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (line_total >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (line_total = quantity * unit_price)
);

CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON orders;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- RLS (017 pattern): viewer reads, agent+ writes.
DROP POLICY IF EXISTS orders_select ON orders;
CREATE POLICY orders_select ON orders FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS orders_insert ON orders;
CREATE POLICY orders_insert ON orders FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS orders_update ON orders;
CREATE POLICY orders_update ON orders FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS orders_delete ON orders;
CREATE POLICY orders_delete ON orders FOR DELETE
  USING (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS order_items_select ON order_items;
CREATE POLICY order_items_select ON order_items FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM orders o
    WHERE o.id = order_items.order_id AND is_account_member(o.account_id)
  ));
DROP POLICY IF EXISTS order_items_insert ON order_items;
CREATE POLICY order_items_insert ON order_items FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM orders o
    WHERE o.id = order_items.order_id AND is_account_member(o.account_id, 'agent')
  ));
DROP POLICY IF EXISTS order_items_update ON order_items;
CREATE POLICY order_items_update ON order_items FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM orders o
    WHERE o.id = order_items.order_id AND is_account_member(o.account_id, 'agent')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM orders o
    WHERE o.id = order_items.order_id AND is_account_member(o.account_id, 'agent')
  ));
DROP POLICY IF EXISTS order_items_delete ON order_items;
CREATE POLICY order_items_delete ON order_items FOR DELETE
  USING (EXISTS (
    SELECT 1 FROM orders o
    WHERE o.id = order_items.order_id AND is_account_member(o.account_id, 'agent')
  ));

-- Explicit Data API grants (064 pattern; RLS still applies).
GRANT SELECT, INSERT, UPDATE, DELETE ON orders, order_items TO authenticated;
GRANT ALL ON orders, order_items TO service_role;
GRANT USAGE, SELECT ON SEQUENCE orders_order_number_seq TO authenticated, service_role;
