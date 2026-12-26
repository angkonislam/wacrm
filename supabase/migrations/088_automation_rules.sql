-- ============================================================
-- 088_automation_rules.sql — [CUSTOM — Angkon's fork]
-- Automation Rules (Chatwoot-gap #3): business-hours away reply
-- + cross-channel keyword auto-replies. Registry row 24; see
-- src/features/automation-rules/README.md.
--
-- Number pre-allocated: 087 belongs to the unmerged Labels +
-- Team Assign PR (#20), so this feature takes 088 even though
-- it may merge before/after it. Migrations apply in filename
-- order on merge to main; 088 has no dependency on 087.
--
-- Why NEW tables instead of extending comment_automation_rules
-- (082)? That table is comment-to-DM shaped: one keyword, a
-- single non-WhatsApp channel, optional post_id + public reply.
-- These rules are DM-shaped: many keywords, exact/contains,
-- scope all-or-one of five channels (incl. WhatsApp), cooldown.
-- Reusing it would mix two semantics in every per-channel rules
-- list and risk double-firing. The old table keeps doing
-- comment-to-DM (FB/IG) and per-channel FAQ (TikTok/Website).
--
--   automation_settings       one row per account: away on/off,
--                             timezone, weekly hours JSONB
--                             [{day,enabled,open,close} x7],
--                             away message, away cooldown.
--   automation_keyword_rules  keyword(s) -> reply, match type,
--                             channel scope, cooldown, enabled.
--   automation_reply_state    cooldown claim ledger: last auto-
--                             reply per (conversation, rule) so
--                             a customer is not spammed. The
--                             engine claims atomically (insert,
--                             else conditional update) before
--                             sending. conversation_key is text:
--                             WhatsApp conversations.id or
--                             channel_conversations.id.
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS automation_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  away_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kuala_Lumpur',
  hours JSONB NOT NULL DEFAULT '[
    {"day":0,"enabled":true,"open":"09:00","close":"21:00"},
    {"day":1,"enabled":true,"open":"09:00","close":"21:00"},
    {"day":2,"enabled":true,"open":"09:00","close":"21:00"},
    {"day":3,"enabled":true,"open":"09:00","close":"21:00"},
    {"day":4,"enabled":true,"open":"09:00","close":"21:00"},
    {"day":5,"enabled":true,"open":"09:00","close":"21:00"},
    {"day":6,"enabled":true,"open":"09:00","close":"21:00"}
  ]'::jsonb,
  away_message TEXT NOT NULL DEFAULT '',
  away_cooldown_hours INTEGER NOT NULL DEFAULT 12
    CHECK (away_cooldown_hours >= 0 AND away_cooldown_hours <= 168),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS automation_keyword_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  keywords TEXT[] NOT NULL DEFAULT '{}',
  match_type TEXT NOT NULL DEFAULT 'contains'
    CHECK (match_type IN ('exact', 'contains')),
  channel_scope TEXT NOT NULL DEFAULT 'all'
    CHECK (channel_scope IN ('all', 'whatsapp', 'facebook', 'instagram', 'tiktok', 'website')),
  reply_text TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  cooldown_hours INTEGER NOT NULL DEFAULT 12
    CHECK (cooldown_hours >= 0 AND cooldown_hours <= 168),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_automation_rules_account
  ON automation_keyword_rules(account_id, enabled, created_at);

CREATE TABLE IF NOT EXISTS automation_reply_state (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL
    CHECK (channel IN ('whatsapp', 'facebook', 'instagram', 'tiktok', 'website')),
  conversation_key TEXT NOT NULL,
  -- 'away' or an automation_keyword_rules.id as text.
  rule_key TEXT NOT NULL,
  last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, channel, conversation_key, rule_key)
);

ALTER TABLE automation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_keyword_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_reply_state ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON automation_settings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON automation_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON automation_keyword_rules;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON automation_keyword_rules
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Viewer read-only, owner/admin write (settings send messages as
-- the business, so agent/viewer must not change them — same bar
-- as comment_automation_rules in 082). Mutations also go through
-- service-role API routes after requireRole('admin').
DROP POLICY IF EXISTS automation_settings_select ON automation_settings;
CREATE POLICY automation_settings_select ON automation_settings
  FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS automation_settings_write ON automation_settings;
CREATE POLICY automation_settings_write ON automation_settings
  FOR ALL USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS automation_rules_select ON automation_keyword_rules;
CREATE POLICY automation_rules_select ON automation_keyword_rules
  FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS automation_rules_write ON automation_keyword_rules;
CREATE POLICY automation_rules_write ON automation_keyword_rules
  FOR ALL USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- Cooldown ledger is server-only bookkeeping: members may read
-- (debugging "why no reply?"), only the service role writes.
DROP POLICY IF EXISTS automation_state_select ON automation_reply_state;
CREATE POLICY automation_state_select ON automation_reply_state
  FOR SELECT USING (is_account_member(account_id));

-- Explicit grants (082 pattern): authenticated reads only;
-- mutations are service-role API only.
REVOKE ALL ON TABLE automation_settings FROM anon, authenticated;
GRANT SELECT ON TABLE automation_settings TO authenticated;
GRANT ALL ON automation_settings TO service_role;

REVOKE ALL ON TABLE automation_keyword_rules FROM anon, authenticated;
GRANT SELECT ON TABLE automation_keyword_rules TO authenticated;
GRANT ALL ON automation_keyword_rules TO service_role;

REVOKE ALL ON TABLE automation_reply_state FROM anon, authenticated;
GRANT SELECT ON TABLE automation_reply_state TO authenticated;
GRANT ALL ON automation_reply_state TO service_role;
