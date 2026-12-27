-- ============================================================
-- 093_call_logs.sql — [CUSTOM — Angkon's fork] Call Centre Lite
-- (see CUSTOM-FEATURES.md registry row 29 and
-- src/features/call-centre/README.md)
--
-- NOTE: 093 was pre-allocated while sibling features were built in
-- parallel (087 labels/team-assign, 088 automation rules,
-- 089 reports, 090 email inbox, 091 PWA/push, 092 AI sales agent).
-- Migrations must still be applied in numeric order; this file has
-- no dependency on 087-092.
--
-- Adds account-scoped `call_logs`: one row per phone/WhatsApp call
-- staff make (or receive) to confirm orders and follow up customers.
-- NO PBX/provider integration — staff dial from their own phone via
-- tel:/wa.me links and log the outcome here. `recording_url` is a
-- pasted link only (e.g. from a phone recorder app); a future
-- Twilio/Exotel/local-SIP integration can fill the same columns.
-- `callback_due_at` powers the follow-up queue: a log with a due
-- time and no `callback_done_at` is an open callback reminder.
--
-- Patterns follow existing migrations exactly:
--   * account_id tenancy + is_account_member() RLS (017):
--     viewers read, agents+ write (operational data, like orders).
--   * composite (id, account_id) foreign keys (072/075/078) so a
--     call log can never point at another account's contact/order.
--   * explicit grants for the Data API roles (064).
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS call_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Nullable + SET NULL: deleting a contact/order must not erase
  -- call history (agent stats stay true); the note keeps context.
  contact_id UUID,
  order_id UUID,
  -- Who made/took the call. agent_name is a snapshot so stats and
  -- history stay readable if the staff account is later removed.
  agent_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  agent_name TEXT,
  direction TEXT NOT NULL DEFAULT 'out'
    CHECK (direction IN ('in', 'out')),
  outcome TEXT NOT NULL
    CHECK (outcome IN (
      'confirmed', 'no-answer', 'busy', 'wrong-number',
      'callback-later', 'cancelled-by-customer', 'other'
    )),
  note TEXT,
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  -- Pasted link only — no provider upload/credentials in this feature.
  recording_url TEXT
    CHECK (recording_url IS NULL OR recording_url ~ '^https?://'),
  -- Follow-up reminder: set for callback-later (and optionally
  -- no-answer/busy). Open while callback_done_at IS NULL.
  callback_due_at TIMESTAMPTZ,
  callback_done_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_call_logs_account_created
  ON call_logs(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_logs_contact
  ON call_logs(contact_id, created_at DESC) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_call_logs_order
  ON call_logs(order_id, created_at DESC) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_call_logs_account_agent_created
  ON call_logs(account_id, agent_id, created_at DESC);
-- Open-callback queue: due-time order, done rows excluded.
CREATE INDEX IF NOT EXISTS idx_call_logs_open_callbacks
  ON call_logs(account_id, callback_due_at)
  WHERE callback_due_at IS NOT NULL AND callback_done_at IS NULL;

-- Same-account links (072 pattern): composite FKs need a unique
-- (id, account_id) index on the referenced table. contacts (072)
-- and orders (078) already have theirs; create defensively anyway.
CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_id_account
  ON contacts(id, account_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_id_account
  ON orders(id, account_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'call_logs_contact_same_account') THEN
    ALTER TABLE call_logs ADD CONSTRAINT call_logs_contact_same_account
      FOREIGN KEY (contact_id, account_id)
      REFERENCES contacts(id, account_id) ON DELETE SET NULL (contact_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'call_logs_order_same_account') THEN
    ALTER TABLE call_logs ADD CONSTRAINT call_logs_order_same_account
      FOREIGN KEY (order_id, account_id)
      REFERENCES orders(id, account_id) ON DELETE SET NULL (order_id);
  END IF;
END $$;

ALTER TABLE call_logs ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON call_logs;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON call_logs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- RLS (017 pattern): viewer reads, agent+ writes.
DROP POLICY IF EXISTS call_logs_select ON call_logs;
CREATE POLICY call_logs_select ON call_logs FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS call_logs_insert ON call_logs;
CREATE POLICY call_logs_insert ON call_logs FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS call_logs_update ON call_logs;
CREATE POLICY call_logs_update ON call_logs FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS call_logs_delete ON call_logs;
CREATE POLICY call_logs_delete ON call_logs FOR DELETE
  USING (is_account_member(account_id, 'agent'));

-- Explicit Data API grants (064 pattern; RLS still applies).
GRANT SELECT, INSERT, UPDATE, DELETE ON call_logs TO authenticated;
GRANT ALL ON call_logs TO service_role;
