-- ============================================================
-- 085_website_chat.sql — [CUSTOM — Angkon's fork]
-- Phase 2 #3: Website live chat. Channel tables already exist
-- (migration 082, channel = 'website'); this adds:
--   channel_integrations.config JSONB
--     Widget settings: title, greeting, brand color,
--     allowed_domains (CORS allowlist), require_contact.
--     external_id holds the PUBLIC site key (wsk_…) that goes
--     in the one-line embed snippet — it is not a secret; the
--     locks are the domain allowlist + rate limit + spam guard.
--   channel_conversations.page_url
--     Product/page URL the visitor chatted from (latest).
-- FAQ keyword auto-replies reuse comment_automation_rules
-- with channel='website' (post_id/public_reply_text NULL).
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE channel_integrations
  ADD COLUMN IF NOT EXISTS config JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN channel_integrations.config IS
  'Per-channel settings JSON. For channel=website: {title, greeting, color, allowedDomains[], requireContact}. external_id = public site key.';

ALTER TABLE channel_conversations
  ADD COLUMN IF NOT EXISTS page_url TEXT;

COMMENT ON COLUMN channel_conversations.page_url IS
  'For channel=website: latest page/product URL the visitor chatted from.';

-- config is safe for authenticated admins to read (no secrets);
-- extend the 082 column grant.
GRANT SELECT (config) ON TABLE channel_integrations TO authenticated;

-- Site-key lookup on the public widget API.
CREATE INDEX IF NOT EXISTS idx_channel_integrations_website_key
  ON channel_integrations (external_id)
  WHERE channel = 'website' AND external_id IS NOT NULL;
