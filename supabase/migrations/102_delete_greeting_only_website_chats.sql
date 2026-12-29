-- [CUSTOM — Angkon's fork] 2026-12-29: delete greeting-only
-- website-chat threads created by page loads before the fix
-- (conversation now starts only on the first real message).
-- Strict criteria: website channel, no linked contact, NO
-- inbound message ever, and every stored message (if any) is
-- the bot greeting. Real chats/contacts are untouched.
-- channel_messages cascade-delete with the conversation;
-- polymorphic conversation_labels rows are removed first.

DELETE FROM conversation_labels cl
USING channel_conversations cc
WHERE cl.channel = 'website'
  AND cl.conversation_id = cc.id
  AND cc.channel = 'website'
  AND cc.contact_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM channel_messages m
    WHERE m.conversation_id = cc.id
      AND m.direction = 'inbound'
  )
  AND NOT EXISTS (
    SELECT 1 FROM channel_messages m
    WHERE m.conversation_id = cc.id
      AND COALESCE(m.source, '') <> 'website_greeting'
  );

DELETE FROM channel_conversations cc
WHERE cc.channel = 'website'
  AND cc.contact_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM channel_messages m
    WHERE m.conversation_id = cc.id
      AND m.direction = 'inbound'
  )
  AND NOT EXISTS (
    SELECT 1 FROM channel_messages m
    WHERE m.conversation_id = cc.id
      AND COALESCE(m.source, '') <> 'website_greeting'
  );
