-- [CUSTOM — Angkon's fork]
-- 089_reports_csat.sql — Reports + CSAT (Chatwoot-gap #4).
-- See CUSTOM-FEATURES.md registry row 25 and
-- src/features/reports/README.md.
--
-- Migration numbers were pre-allocated across parallel PRs:
-- 087 = Labels + Team Assign (PR #20), 088 = Automation Rules
-- (PR #21), 089 = this Reports + CSAT PR. If those merge in a
-- different order the numbers still apply cleanly (no table
-- depends on 087/088).
--
-- Reports themselves are COMPUTED from existing tables
-- (conversations/messages, channel_*, orders/order_payments,
-- broadcasts) — no report tables. This migration only adds:
--   csat_settings   per-account toggle; auto-send on close is
--                   OFF by default, manual "Ask rating" is the
--                   normal path.
--   csat_requests   one rating ask: public token is stored as a
--                   SHA-256 hash only, one-time, expires (7 days
--                   set by the app).
--   csat_ratings    the customer's 1-5 answer (+ comment),
--                   via link page or a "1".."5" keyword reply.
--   channel_messages.sender_id — which staff member sent a
--                   channel reply (WhatsApp messages already
--                   have sender_id); needed for per-staff
--                   reports. Stamped by the reply API routes.
--   conversations.closed_at / channel_conversations.closed_at
--                   — stamped by trigger on status -> 'closed'
--                   (cleared on reopen) so resolution counts
--                   can be dated. Rows closed before this
--                   migration keep NULL (unknown close date).
-- Idempotent — safe to run multiple times.

CREATE TABLE IF NOT EXISTS csat_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  -- NEVER auto-send rating requests unless the owner/admin
  -- explicitly turns this on (default OFF).
  auto_send_on_close BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS csat_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'facebook', 'instagram', 'tiktok', 'website')),
  -- Exactly one conversation link: WhatsApp conversations.id OR
  -- channel_conversations.id. Composite same-account FKs below.
  conversation_id UUID,
  channel_conversation_id UUID,
  contact_id UUID,
  -- SHA-256 hex of the public /rate/<token> token. The raw
  -- token is shown/sent once and never stored.
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'answered', 'expired')),
  requested_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- 'manual' = staff clicked Ask rating; 'auto' = toggle-driven
  -- send on conversation close.
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'auto')),
  expires_at TIMESTAMPTZ NOT NULL,
  answered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Not both (app sets exactly one; both NULL only after the
  -- conversation is deleted and the FK sets it NULL).
  CHECK (conversation_id IS NULL OR channel_conversation_id IS NULL)
);

CREATE TABLE IF NOT EXISTS csat_ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  request_id UUID NOT NULL UNIQUE REFERENCES csat_requests(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT,
  -- 'link' = public /rate page; 'keyword' = customer replied
  -- "1".."5" in chat while a request was pending.
  source TEXT NOT NULL DEFAULT 'link' CHECK (source IN ('link', 'keyword')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_csat_requests_account_created
  ON csat_requests(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_csat_requests_conversation
  ON csat_requests(conversation_id, status) WHERE conversation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_csat_requests_channel_conversation
  ON csat_requests(channel_conversation_id, status)
  WHERE channel_conversation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_csat_ratings_account_created
  ON csat_ratings(account_id, created_at DESC);

-- Same-account links (072 pattern).
CREATE UNIQUE INDEX IF NOT EXISTS idx_channel_conversations_id_account
  ON channel_conversations(id, account_id);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'csat_requests_conversation_same_account') THEN
    ALTER TABLE csat_requests ADD CONSTRAINT csat_requests_conversation_same_account
      FOREIGN KEY (conversation_id, account_id)
      REFERENCES conversations(id, account_id) ON DELETE SET NULL (conversation_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'csat_requests_channel_conversation_same_account') THEN
    ALTER TABLE csat_requests ADD CONSTRAINT csat_requests_channel_conversation_same_account
      FOREIGN KEY (channel_conversation_id, account_id)
      REFERENCES channel_conversations(id, account_id)
      ON DELETE SET NULL (channel_conversation_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'csat_requests_contact_same_account') THEN
    ALTER TABLE csat_requests ADD CONSTRAINT csat_requests_contact_same_account
      FOREIGN KEY (contact_id, account_id)
      REFERENCES contacts(id, account_id) ON DELETE SET NULL (contact_id);
  END IF;
END $$;

-- Per-staff attribution for channel replies + dated resolutions.
ALTER TABLE channel_messages
  ADD COLUMN IF NOT EXISTS sender_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_channel_messages_account_created
  ON channel_messages(account_id, created_at DESC);

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
ALTER TABLE channel_conversations
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION stamp_conversation_closed_at()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status = 'closed' AND OLD.status IS DISTINCT FROM 'closed' THEN
    NEW.closed_at = NOW();
  ELSIF NEW.status <> 'closed' THEN
    NEW.closed_at = NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS stamp_closed_at ON conversations;
CREATE TRIGGER stamp_closed_at BEFORE UPDATE OF status ON conversations
  FOR EACH ROW EXECUTE FUNCTION stamp_conversation_closed_at();
DROP TRIGGER IF EXISTS stamp_closed_at ON channel_conversations;
CREATE TRIGGER stamp_closed_at BEFORE UPDATE OF status ON channel_conversations
  FOR EACH ROW EXECUTE FUNCTION stamp_conversation_closed_at();

ALTER TABLE csat_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE csat_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE csat_ratings ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON csat_settings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON csat_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- RLS (017/082 pattern): viewer reads reports/CSAT; writes are
-- service-role API only (role-checked server-side: agent+ asks,
-- admin+ changes the toggle). Policies below also bound any
-- direct authenticated write attempt.
DROP POLICY IF EXISTS csat_settings_select ON csat_settings;
CREATE POLICY csat_settings_select ON csat_settings
  FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS csat_settings_write ON csat_settings;
CREATE POLICY csat_settings_write ON csat_settings
  FOR ALL USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS csat_requests_select ON csat_requests;
CREATE POLICY csat_requests_select ON csat_requests
  FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS csat_requests_write ON csat_requests;
CREATE POLICY csat_requests_write ON csat_requests
  FOR ALL USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS csat_ratings_select ON csat_ratings;
CREATE POLICY csat_ratings_select ON csat_ratings
  FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS csat_ratings_write ON csat_ratings;
CREATE POLICY csat_ratings_write ON csat_ratings
  FOR ALL USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

-- Explicit grants (064/082 patterns): authenticated SELECT only
-- (RLS still applies); the public rating page and all writes go
-- through service-role API routes. token_hash is never granted.
REVOKE ALL ON TABLE csat_settings FROM anon, authenticated;
GRANT SELECT ON TABLE csat_settings TO authenticated;
GRANT ALL ON csat_settings TO service_role;

REVOKE ALL ON TABLE csat_requests FROM anon, authenticated;
GRANT SELECT (
  id, account_id, channel, conversation_id, channel_conversation_id,
  contact_id, status, requested_by, source, expires_at, answered_at,
  created_at
) ON TABLE csat_requests TO authenticated;
GRANT ALL ON csat_requests TO service_role;

REVOKE ALL ON TABLE csat_ratings FROM anon, authenticated;
GRANT SELECT ON TABLE csat_ratings TO authenticated;
GRANT ALL ON csat_ratings TO service_role;
