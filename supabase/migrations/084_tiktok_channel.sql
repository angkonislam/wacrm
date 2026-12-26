-- ============================================================
-- 084_tiktok_channel.sql — [CUSTOM — Angkon's fork]
-- Phase 2 #4: TikTok channel. The channel tables already
-- exist (migration 082, channel = 'tiktok'); this migration
-- only adds what TikTok needs on top:
--   contacts.tiktok_id / tiktok_username
--     A TikTok customer becomes a CRM contact keyed by
--     unique_identifier. phone stays '' (migration 040 BSUID
--     precedent), so WhatsApp broadcast never sees a fake
--     number. Username is display only, never an identity key.
--   channel_conversations.external_conversation_id
--     TikTok replies go to a conversation_id (from the
--     webhook), not to a user id — store it on the thread.
-- DM keyword auto-reply rules reuse comment_automation_rules
-- with channel='tiktok' (post_id/public_reply_text NULL —
-- TikTok has no comment-to-DM path for our region).
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS tiktok_id TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_username TEXT;

COMMENT ON COLUMN contacts.tiktok_id IS
  'TikTok unique_identifier from the Business Messaging webhook. Stable per user; the identity key for TikTok-only contacts (phone = '''').';
COMMENT ON COLUMN contacts.tiktok_username IS
  'TikTok username without @. Display only — usernames are user-changeable, never a lookup key.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_tiktok_id
  ON contacts (account_id, tiktok_id)
  WHERE tiktok_id IS NOT NULL;

ALTER TABLE channel_conversations
  ADD COLUMN IF NOT EXISTS external_conversation_id TEXT;

COMMENT ON COLUMN channel_conversations.external_conversation_id IS
  'For channel=tiktok: the TikTok conversation_id replies are sent to. NULL for other channels.';
