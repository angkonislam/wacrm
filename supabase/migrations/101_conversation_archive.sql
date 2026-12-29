-- 101_conversation_archive.sql — [CUSTOM — Angkon's fork]
-- Conversation archive flag for every channel: WhatsApp
-- (conversations) + Facebook/Instagram/TikTok/Website/Email
-- (channel_conversations). NULL = active, set = archived.
-- See CUSTOM-FEATURES.md and src/features/conversation-actions/README.md.
-- Idempotent.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE channel_conversations ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_conversations_archived ON conversations(account_id, archived_at);
CREATE INDEX IF NOT EXISTS idx_channel_conversations_archived ON channel_conversations(account_id, channel, archived_at);
