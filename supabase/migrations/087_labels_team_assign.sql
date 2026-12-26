-- ============================================================
-- 087_labels_team_assign.sql — [CUSTOM — Angkon's fork]
-- Labels + team assign (Chatwoot-gap #2). See CUSTOM-FEATURES.md
-- registry and src/features/labels-team-assign/README.md.
--
--   labels               conversation label definitions with a
--                        color (Urgent, Payment pending, ...),
--                        managed in Settings → Labels.
--   conversation_labels  polymorphic link: channel + conversation
--                        id, so ONE label system covers WhatsApp
--                        (upstream `conversations`) AND the Phase 2
--                        channels (channel_conversations: facebook /
--                        instagram / tiktok / website). No FK on
--                        conversation_id (two parent tables); the API
--                        validates the conversation belongs to the
--                        account before attaching.
--   channel_conversations.assigned_agent_id
--                        team assignment for channel threads.
--                        WhatsApp already has
--                        conversations.assigned_agent_id (001) with
--                        its assign UI + notification trigger, so it
--                        is reused as-is, not duplicated.
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS labels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  color TEXT NOT NULL DEFAULT '#3b82f6'
    CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One label name per account (case-insensitive).
CREATE UNIQUE INDEX IF NOT EXISTS idx_labels_account_name
  ON labels (account_id, lower(btrim(name)));

CREATE TABLE IF NOT EXISTS conversation_labels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  label_id UUID NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (
    channel IN ('whatsapp', 'facebook', 'instagram', 'tiktok', 'website')
  ),
  -- conversations.id (whatsapp) or channel_conversations.id (others).
  conversation_id UUID NOT NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (label_id, channel, conversation_id)
);
CREATE INDEX IF NOT EXISTS idx_conversation_labels_lookup
  ON conversation_labels (account_id, channel, conversation_id);
CREATE INDEX IF NOT EXISTS idx_conversation_labels_label
  ON conversation_labels (label_id);

ALTER TABLE channel_conversations
  ADD COLUMN IF NOT EXISTS assigned_agent_id UUID;
CREATE INDEX IF NOT EXISTS idx_channel_conversations_assignee
  ON channel_conversations (account_id, assigned_agent_id);

ALTER TABLE labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_labels ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON labels;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON labels
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Viewer read-only, agent+ edit (075/082 pattern). Writes also go
-- through role-checked API routes; RLS is the second lock.
DROP POLICY IF EXISTS labels_select ON labels;
CREATE POLICY labels_select ON labels
  FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS labels_write ON labels;
CREATE POLICY labels_write ON labels
  FOR ALL USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS conversation_labels_select ON conversation_labels;
CREATE POLICY conversation_labels_select ON conversation_labels
  FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS conversation_labels_write ON conversation_labels;
CREATE POLICY conversation_labels_write ON conversation_labels
  FOR ALL USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

-- Explicit grants (064 pattern). Mutations are service-role API
-- only (role-checked server-side), like the channel tables (082).
REVOKE ALL ON TABLE labels FROM anon, authenticated;
GRANT SELECT ON TABLE labels TO authenticated;
GRANT ALL ON labels TO service_role;

REVOKE ALL ON TABLE conversation_labels FROM anon, authenticated;
GRANT SELECT ON TABLE conversation_labels TO authenticated;
GRANT ALL ON conversation_labels TO service_role;
