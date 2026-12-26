-- ============================================================
-- 082_facebook_channel.sql — [CUSTOM — Angkon's fork]
-- Phase 2 #1: Facebook channel (Messenger inbox + comment
-- automation). See CUSTOM-FEATURES.md registry row 18 and
-- src/features/facebook-channel/README.md.
--
-- Channel-AGNOSTIC tables on purpose: Phase 2 continues with
-- Instagram, Website live-chat and TikTok, and all four share
-- this shape (channel column distinguishes them):
--   channel_integrations  one connected account per channel
--                         (Facebook Page now; IG account, website
--                         widget, TikTok account later). Access
--                         token ENCRYPTED, column never granted
--                         to authenticated (074/076 pattern).
--   channel_conversations one thread per external user (PSID
--                         for Facebook). contact_id optionally
--                         links a CRM contact once known.
--   channel_messages      inbound/outbound messages, incl.
--                         comment-sourced ones (post/comment ids).
--   comment_automation_rules keyword -> DM (+ optional public
--                         reply); post_id NULL = any post, set =
--                         that post/video only (different keyword
--                         per video, Angkon's standing rule).
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS channel_integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('facebook', 'instagram', 'website', 'tiktok')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  -- External identity: Facebook Page ID / IG user id / site key.
  external_id TEXT,
  display_name TEXT,
  -- AES-256-GCM ciphertext (src/lib/whatsapp/encryption.ts format).
  -- Plaintext is never shown again after saving.
  access_token_encrypted TEXT,
  -- Webhook verify token shown in Settings for Meta app setup.
  -- Not a credential by itself (signature check is the lock).
  verify_token TEXT,
  last_event_at TIMESTAMPTZ,
  last_event_type TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, channel)
);

CREATE TABLE IF NOT EXISTS channel_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('facebook', 'instagram', 'website', 'tiktok')),
  integration_id UUID REFERENCES channel_integrations(id) ON DELETE SET NULL,
  -- PSID (Facebook) / IGSID / visitor id / TikTok open id.
  external_user_id TEXT NOT NULL,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  display_name TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'closed')),
  last_message_text TEXT,
  last_message_at TIMESTAMPTZ,
  -- Drives the 24h reply window (Messenger/IG policy).
  last_customer_message_at TIMESTAMPTZ,
  unread_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, channel, external_user_id)
);

CREATE TABLE IF NOT EXISTS channel_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES channel_conversations(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('facebook', 'instagram', 'website', 'tiktok')),
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'agent', 'bot')),
  content_text TEXT,
  -- Where it came from: messenger DM, post comment, private reply…
  source TEXT NOT NULL DEFAULT 'messenger',
  external_message_id TEXT,
  post_id TEXT,
  comment_id TEXT,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sending', 'sent', 'delivered', 'read', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Webhook replay dedupe (Meta retries deliveries).
CREATE UNIQUE INDEX IF NOT EXISTS idx_channel_messages_external
  ON channel_messages(account_id, channel, external_message_id)
  WHERE external_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_channel_messages_conversation
  ON channel_messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_channel_conversations_account
  ON channel_conversations(account_id, channel, last_message_at DESC);

CREATE TABLE IF NOT EXISTS comment_automation_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'facebook' CHECK (channel IN ('facebook', 'instagram', 'website', 'tiktok')),
  keyword TEXT NOT NULL,
  -- NULL = any post; set = only this post/video id.
  post_id TEXT,
  dm_reply_text TEXT NOT NULL,
  public_reply_text TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_comment_rules_account
  ON comment_automation_rules(account_id, channel, enabled);

ALTER TABLE channel_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE comment_automation_rules ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON channel_integrations;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON channel_integrations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON channel_conversations;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON channel_conversations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON comment_automation_rules;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON comment_automation_rules
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Integrations: owner/admin only (token management). Writes go
-- through service-role API routes after requireRole('admin').
DROP POLICY IF EXISTS channel_integrations_select ON channel_integrations;
CREATE POLICY channel_integrations_select ON channel_integrations
  FOR SELECT USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS channel_integrations_insert ON channel_integrations;
CREATE POLICY channel_integrations_insert ON channel_integrations
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS channel_integrations_update ON channel_integrations;
CREATE POLICY channel_integrations_update ON channel_integrations
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS channel_integrations_delete ON channel_integrations;
CREATE POLICY channel_integrations_delete ON channel_integrations
  FOR DELETE USING (is_account_member(account_id, 'admin'));

-- Conversations/messages/rules: viewer read, agent+ write (075 pattern).
DROP POLICY IF EXISTS channel_conversations_select ON channel_conversations;
CREATE POLICY channel_conversations_select ON channel_conversations
  FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS channel_conversations_write ON channel_conversations;
CREATE POLICY channel_conversations_write ON channel_conversations
  FOR ALL USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS channel_messages_select ON channel_messages;
CREATE POLICY channel_messages_select ON channel_messages
  FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS channel_messages_write ON channel_messages;
CREATE POLICY channel_messages_write ON channel_messages
  FOR ALL USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS comment_rules_select ON comment_automation_rules;
CREATE POLICY comment_rules_select ON comment_automation_rules
  FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS comment_rules_write ON comment_automation_rules;
CREATE POLICY comment_rules_write ON comment_automation_rules
  FOR ALL USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- Explicit grants (064 + 074 patterns): authenticated reads safe
-- columns only — never access_token_encrypted. Mutations are
-- service-role API only (role-checked server-side).
REVOKE ALL ON TABLE channel_integrations FROM anon, authenticated;
GRANT SELECT (
  id, account_id, channel, enabled, external_id, display_name,
  verify_token, last_event_at, last_event_type, created_by,
  created_at, updated_at
) ON TABLE channel_integrations TO authenticated;
GRANT ALL ON channel_integrations TO service_role;

REVOKE ALL ON TABLE channel_conversations FROM anon, authenticated;
GRANT SELECT ON TABLE channel_conversations TO authenticated;
GRANT ALL ON channel_conversations TO service_role;

REVOKE ALL ON TABLE channel_messages FROM anon, authenticated;
GRANT SELECT ON TABLE channel_messages TO authenticated;
GRANT ALL ON channel_messages TO service_role;

REVOKE ALL ON TABLE comment_automation_rules FROM anon, authenticated;
GRANT SELECT ON TABLE comment_automation_rules TO authenticated;
GRANT ALL ON comment_automation_rules TO service_role;
