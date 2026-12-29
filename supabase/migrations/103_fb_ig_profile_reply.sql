-- ============================================================
-- 103_fb_ig_profile_reply.sql — [CUSTOM — Angkon's fork]
-- Facebook/Instagram live-test fixes (2026-12-30):
--   channel_conversations.avatar_url / external_username
--     Sender profile fetched from Meta Graph (name was never
--     fetched, so the inbox showed the raw PSID/IGSID).
--   channel_conversations.source_kind ('dm' | 'comment')
--     Comment threads live in a different ID namespace than
--     DM threads; replies there must go via private reply
--     (recipient.comment_id), not recipient.id.
--   channel_messages.error_detail
--     Meta's rejection reason for failed sends (was swallowed).
--   contacts.facebook_id
--     FB customers become CRM contacts (IG parity, 083).
--   touch_channel_conversation() RPC
--     Atomic unread increment (read-modify-write race).
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE channel_conversations
  ADD COLUMN IF NOT EXISTS avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS external_username TEXT,
  ADD COLUMN IF NOT EXISTS source_kind TEXT NOT NULL DEFAULT 'dm';

ALTER TABLE channel_conversations
  DROP CONSTRAINT IF EXISTS channel_conversations_source_kind_check;
ALTER TABLE channel_conversations
  ADD CONSTRAINT channel_conversations_source_kind_check
  CHECK (source_kind IN ('dm', 'comment'));

-- Backfill: threads whose only inbound messages are comments.
UPDATE channel_conversations c
SET source_kind = 'comment'
WHERE c.channel IN ('facebook', 'instagram')
  AND EXISTS (
    SELECT 1 FROM channel_messages m
    WHERE m.conversation_id = c.id
      AND m.direction = 'inbound' AND m.source = 'comment'
  )
  AND NOT EXISTS (
    SELECT 1 FROM channel_messages m
    WHERE m.conversation_id = c.id
      AND m.direction = 'inbound' AND m.source <> 'comment'
  );

ALTER TABLE channel_messages
  ADD COLUMN IF NOT EXISTS error_detail TEXT;

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS facebook_id TEXT;

COMMENT ON COLUMN contacts.facebook_id IS
  'Page-scoped user ID (PSID) from the Facebook channel webhook. Stable per (user, Page); identity key for FB-only contacts (phone = '''').';

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_facebook_id
  ON contacts (account_id, facebook_id)
  WHERE facebook_id IS NOT NULL;

-- Atomic conversation touch: last-message fields + unread
-- increment in one UPDATE (parallel webhooks cannot lose
-- increments). Service-role only (webhook/reply paths).
CREATE OR REPLACE FUNCTION touch_channel_conversation(
  p_conversation_id UUID,
  p_account_id UUID,
  p_text TEXT,
  p_customer_message BOOLEAN
) RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE channel_conversations
  SET last_message_text = LEFT(p_text, 200),
      last_message_at = NOW(),
      last_customer_message_at = CASE
        WHEN p_customer_message THEN NOW()
        ELSE last_customer_message_at END,
      unread_count = CASE
        WHEN p_customer_message THEN unread_count + 1
        ELSE unread_count END
  WHERE id = p_conversation_id AND account_id = p_account_id;
$$;

REVOKE ALL ON FUNCTION touch_channel_conversation(UUID, UUID, TEXT, BOOLEAN)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION touch_channel_conversation(UUID, UUID, TEXT, BOOLEAN)
  TO service_role;
