-- ============================================================
-- 076_woocommerce_sync.sql — [CUSTOM — Angkon's fork]
-- WooCommerce Sync (roadmap feature #2; see CUSTOM-FEATURES.md
-- registry row 8 and src/features/woocommerce-sync/README.md)
--
-- 1. orders gains external identity (external_source/external_id)
--    so a WooCommerce order maps to exactly one CRM order per
--    account — webhook replays/updates dedupe on the unique
--    partial index instead of creating duplicates.
--    external_updated_at stores the store's date_modified so
--    out-of-order deliveries can be ignored.
-- 2. woocommerce_integrations holds per-account webhook settings.
--    The webhook secret is stored ENCRYPTED (same AES-256-GCM
--    helper + ENCRYPTION_KEY as WhatsApp tokens) and the column
--    is never granted to the authenticated role (074 pattern) —
--    only the service-role API routes read/write it, after an
--    owner/admin role check.
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE orders ADD COLUMN IF NOT EXISTS external_source TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS external_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS external_updated_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_account_external
  ON orders(account_id, external_source, external_id)
  WHERE external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS woocommerce_integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  -- AES-256-GCM ciphertext (src/lib/whatsapp/encryption.ts format).
  -- Plaintext is shown to the admin exactly once, at generation.
  webhook_secret_encrypted TEXT,
  store_url TEXT,
  last_event_at TIMESTAMPTZ,
  last_event_topic TEXT,
  last_order_synced_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE woocommerce_integrations ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON woocommerce_integrations;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON woocommerce_integrations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- RLS: owner/admin only (integration settings + secret management).
-- Writes go through service-role API routes after requireRole('admin');
-- the policies below are defense-in-depth for direct Data API access.
DROP POLICY IF EXISTS woocommerce_integrations_select ON woocommerce_integrations;
CREATE POLICY woocommerce_integrations_select ON woocommerce_integrations
  FOR SELECT USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS woocommerce_integrations_insert ON woocommerce_integrations;
CREATE POLICY woocommerce_integrations_insert ON woocommerce_integrations
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS woocommerce_integrations_update ON woocommerce_integrations;
CREATE POLICY woocommerce_integrations_update ON woocommerce_integrations
  FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS woocommerce_integrations_delete ON woocommerce_integrations;
CREATE POLICY woocommerce_integrations_delete ON woocommerce_integrations
  FOR DELETE USING (is_account_member(account_id, 'admin'));

-- Explicit grants (064 + 074 patterns): authenticated may read the
-- safe columns only — never webhook_secret_encrypted. No direct
-- insert/update/delete grants; mutations are service-role API only.
REVOKE ALL ON TABLE woocommerce_integrations FROM anon, authenticated;
GRANT SELECT (
  id, account_id, enabled, store_url, last_event_at, last_event_topic,
  last_order_synced_at, created_by, created_at, updated_at
) ON TABLE woocommerce_integrations TO authenticated;
GRANT ALL ON woocommerce_integrations TO service_role;
