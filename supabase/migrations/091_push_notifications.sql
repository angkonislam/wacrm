-- ============================================================
-- 091_push_notifications.sql — [CUSTOM — Angkon's fork]
-- PWA + push notifications (Chatwoot-gap #6). See
-- CUSTOM-FEATURES.md registry row 27 and
-- src/features/pwa-push/README.md.
--
-- Migration number pre-allocated in the parallel batch:
-- 087 labels/team-assign (PR #20), 088 automation rules
-- (PR #21), 089 reports, 090 email inbox, 091 this file.
--
--   push_subscriptions      one row per browser/device a user
--                           enabled push on. Endpoint is the
--                           push-service URL — unique. Keys are
--                           the browser's public encryption keys
--                           (p256dh/auth), not credentials.
--   push_notification_prefs per-user toggles (messages /
--                           orders / assigned), Settings →
--                           Mobile app.
-- RLS: own rows only (auth.uid() = user_id) AND still a member
-- of the account. Sending is service-role only (server.ts).
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_account_user
  ON push_subscriptions(account_id, user_id);

CREATE TABLE IF NOT EXISTS push_notification_prefs (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  notify_messages BOOLEAN NOT NULL DEFAULT TRUE,
  notify_orders BOOLEAN NOT NULL DEFAULT TRUE,
  notify_assigned BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, user_id)
);

ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_notification_prefs ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON push_subscriptions;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON push_notification_prefs;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON push_notification_prefs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Own rows only, and only while a member of that account.
DROP POLICY IF EXISTS push_subscriptions_own ON push_subscriptions;
CREATE POLICY push_subscriptions_own ON push_subscriptions
  FOR ALL
  USING (auth.uid() = user_id AND is_account_member(account_id))
  WITH CHECK (auth.uid() = user_id AND is_account_member(account_id));

DROP POLICY IF EXISTS push_notification_prefs_own ON push_notification_prefs;
CREATE POLICY push_notification_prefs_own ON push_notification_prefs
  FOR ALL
  USING (auth.uid() = user_id AND is_account_member(account_id))
  WITH CHECK (auth.uid() = user_id AND is_account_member(account_id));

REVOKE ALL ON TABLE push_subscriptions FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE push_subscriptions TO authenticated;
GRANT ALL ON push_subscriptions TO service_role;

REVOKE ALL ON TABLE push_notification_prefs FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE push_notification_prefs TO authenticated;
GRANT ALL ON push_notification_prefs TO service_role;
