-- ============================================================
-- 083_instagram_channel.sql — [CUSTOM — Angkon's fork]
-- Phase 2 #2: Instagram channel. The channel tables already
-- exist (migration 082, channel = 'instagram'); this migration
-- only adds what Instagram needs on top:
--   contacts.instagram_id / instagram_username
--     An IG customer becomes a CRM contact keyed by IGSID.
--     phone stays '' (migration 040 BSUID precedent — the
--     partial unique index from 022 tolerates ''), so WhatsApp
--     broadcast never sees a fake number. Username is display
--     only, never an identity key (user-changeable).
--   channel_integrations.linked_external_id
--     The Facebook Page ID the IG professional account is
--     linked to (the Page token is what sends IG DMs).
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS instagram_id TEXT,
  ADD COLUMN IF NOT EXISTS instagram_username TEXT;

COMMENT ON COLUMN contacts.instagram_id IS
  'Instagram-scoped user ID (IGSID) from the Instagram channel webhook. Stable per (user, IG account); the identity key for IG-only contacts (phone = '''').';
COMMENT ON COLUMN contacts.instagram_username IS
  'Instagram username without @. Display only — usernames are user-changeable, never a lookup key.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_instagram_id
  ON contacts (account_id, instagram_id)
  WHERE instagram_id IS NOT NULL;

ALTER TABLE channel_integrations
  ADD COLUMN IF NOT EXISTS linked_external_id TEXT;

COMMENT ON COLUMN channel_integrations.linked_external_id IS
  'For channel=instagram: the linked Facebook Page ID. NULL for other channels.';

-- Safe-column grant for the new column (082 pattern: the token
-- column stays service-role only).
GRANT SELECT (linked_external_id) ON TABLE channel_integrations TO authenticated;
