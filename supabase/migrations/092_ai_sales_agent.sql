-- ============================================================
-- 092_ai_sales_agent.sql — [CUSTOM — Angkon's fork] AI Sales
-- Agent (feature 6 of 8, 2026-12-27; registry row 28; see
-- src/features/ai-sales-agent/README.md)
--
-- Number pre-allocated in the 8-feature batch: 087 labels
-- (PR #20), 088 automation rules (PR #21), 089 reports,
-- 090 email inbox, 091 PWA/push, 092 = this feature.
--
-- OFF BY DEFAULT AT EVERY LEVEL: enabled=false, every channel
-- toggle false, mode='draft' (human sends). No settings row at
-- all also means OFF (the code treats missing as defaults).
-- The provider API key is NEVER stored here — env only
-- (AI_AGENT_API_KEY). Settings may hold model + base URL only.
--
-- Tables:
--   ai_agent_settings     one row per account (admin write,
--                         viewer read)
--   ai_conversation_state per-conversation pause/draft/order
--                         state (channel + conversation id;
--                         WhatsApp conversations and channel_
--                         conversations are different tables, so
--                         conversation_id has no FK — account
--                         scoping is enforced by RLS + queries)
--   ai_usage_log          ALREADY EXISTS upstream (033) — this
--                         migration EXTENDS it (channel, source,
--                         outcome, estimated cost, wider mode
--                         check) instead of duplicating it.
-- Also: orders.source gains 'ai-agent' (+ channel names),
-- notifications.type gains 'ai_handover'/'ai_order' and a
-- channel_conversation_id link for non-WhatsApp alerts.
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS ai_agent_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mode TEXT NOT NULL DEFAULT 'draft' CHECK (mode IN ('draft', 'auto')),
  channel_whatsapp BOOLEAN NOT NULL DEFAULT FALSE,
  channel_facebook BOOLEAN NOT NULL DEFAULT FALSE,
  channel_instagram BOOLEAN NOT NULL DEFAULT FALSE,
  channel_tiktok BOOLEAN NOT NULL DEFAULT FALSE,
  channel_website BOOLEAN NOT NULL DEFAULT FALSE,
  shop_rules TEXT NOT NULL DEFAULT '',
  handover_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  language TEXT NOT NULL DEFAULT 'auto'
    CHECK (language IN ('auto', 'bn', 'en', 'banglish')),
  model TEXT,
  base_url TEXT,
  payment_link TEXT,
  delivery_charge NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (delivery_charge >= 0),
  max_turns_per_day INTEGER NOT NULL DEFAULT 20
    CHECK (max_turns_per_day BETWEEN 1 AND 500),
  cooldown_seconds INTEGER NOT NULL DEFAULT 20
    CHECK (cooldown_seconds BETWEEN 0 AND 3600),
  takeover_minutes INTEGER NOT NULL DEFAULT 0
    CHECK (takeover_minutes BETWEEN 0 AND 10080),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_conversation_state (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL
    CHECK (channel IN ('whatsapp', 'facebook', 'instagram', 'tiktok', 'website')),
  conversation_id UUID NOT NULL,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  ai_paused BOOLEAN NOT NULL DEFAULT FALSE,
  pause_reason TEXT,
  paused_at TIMESTAMPTZ,
  resume_at TIMESTAMPTZ,
  pending_draft TEXT,
  pending_draft_at TIMESTAMPTZ,
  last_ai_at TIMESTAMPTZ,
  turns_today INTEGER NOT NULL DEFAULT 0,
  turns_date DATE,
  collected_order JSONB,
  last_order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, channel, conversation_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_conv_state_account_paused
  ON ai_conversation_state(account_id, ai_paused)
  WHERE ai_paused = TRUE;

ALTER TABLE ai_agent_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_conversation_state ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON ai_agent_settings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON ai_agent_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
DROP TRIGGER IF EXISTS set_updated_at ON ai_conversation_state;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON ai_conversation_state
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Settings: viewer read, admin write (settings-class, 081 pattern).
DROP POLICY IF EXISTS ai_agent_settings_select ON ai_agent_settings;
CREATE POLICY ai_agent_settings_select ON ai_agent_settings
  FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS ai_agent_settings_insert ON ai_agent_settings;
CREATE POLICY ai_agent_settings_insert ON ai_agent_settings
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ai_agent_settings_update ON ai_agent_settings;
CREATE POLICY ai_agent_settings_update ON ai_agent_settings
  FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ai_agent_settings_delete ON ai_agent_settings;
CREATE POLICY ai_agent_settings_delete ON ai_agent_settings
  FOR DELETE USING (is_account_member(account_id, 'admin'));

-- Conversation state: viewer read, agent+ write (pause/resume is
-- an inbox action; the engine itself runs as service role).
DROP POLICY IF EXISTS ai_conversation_state_select ON ai_conversation_state;
CREATE POLICY ai_conversation_state_select ON ai_conversation_state
  FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS ai_conversation_state_insert ON ai_conversation_state;
CREATE POLICY ai_conversation_state_insert ON ai_conversation_state
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS ai_conversation_state_update ON ai_conversation_state;
CREATE POLICY ai_conversation_state_update ON ai_conversation_state
  FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS ai_conversation_state_delete ON ai_conversation_state;
CREATE POLICY ai_conversation_state_delete ON ai_conversation_state
  FOR DELETE USING (is_account_member(account_id, 'admin'));

REVOKE ALL ON TABLE ai_agent_settings FROM anon, authenticated;
GRANT SELECT ON TABLE ai_agent_settings TO authenticated;
GRANT ALL ON ai_agent_settings TO service_role;

REVOKE ALL ON TABLE ai_conversation_state FROM anon, authenticated;
GRANT SELECT ON TABLE ai_conversation_state TO authenticated;
GRANT ALL ON ai_conversation_state TO service_role;

-- Extend the upstream usage log (033) for sales-agent turns.
ALTER TABLE ai_usage_log
  ADD COLUMN IF NOT EXISTS channel TEXT,
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'ai_reply',
  ADD COLUMN IF NOT EXISTS outcome TEXT,
  ADD COLUMN IF NOT EXISTS estimated_cost_usd NUMERIC(12, 6);
ALTER TABLE ai_usage_log
  DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE ai_usage_log
  ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'sales_auto', 'sales_draft', 'sales_test'));
CREATE INDEX IF NOT EXISTS idx_ai_usage_log_account_source_created
  ON ai_usage_log(account_id, source, created_at DESC);

-- AI-taken orders: source='ai-agent', channel noted in orders.note.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_source_check;
ALTER TABLE orders ADD CONSTRAINT orders_source_check
  CHECK (source IN (
    'manual', 'whatsapp', 'woocommerce', 'website',
    'ai-agent', 'facebook', 'instagram', 'tiktok'
  ));

-- Staff alerts for handover / AI order via existing notifications.
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS channel_conversation_id UUID
    REFERENCES channel_conversations(id) ON DELETE CASCADE;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'ai_handover', 'ai_order'));
