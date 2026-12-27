-- ============================================================
-- 090_email_inbox.sql — [CUSTOM — Angkon's fork]
-- Chatwoot-gap #5: Email inbox. See CUSTOM-FEATURES.md
-- registry row 26 and src/features/email-inbox/README.md.
--
-- Migration numbers 087/088/089 were pre-allocated to the
-- parallel Labels+Team Assign (PR #20), Automation Rules
-- (PR #21) and Reports+CSAT branches, so email takes 090.
--
-- What this adds:
--   channel = 'email' on the 082 channel tables (conversations
--     are email THREADS: external_user_id = thread key,
--     customer_email = the sender, subject = thread subject).
--   email_settings — one mailbox per account. Non-secret
--     config (IMAP/SMTP host/port/user, from address) plus
--     ENCRYPTED secrets (IMAP/SMTP passwords, Resend webhook
--     signing secret, Resend API key). Secret columns are
--     NEVER granted to authenticated (074/082 pattern) and
--     never exported in Backup (table is not in the export
--     list; stripSecrets also drops password/secret/api_key
--     keys). Plaintext is never shown again after saving.
--   channel_conversations.subject / customer_email
--   channel_messages.subject / email_message_id (RFC
--     Message-ID) / in_reply_to / email_from / email_to
--     for threading by Message-ID / In-Reply-To / References.
--   contacts.email already exists (001); add a lookup index
--     on lower(email). NOT unique: older contacts may share
--     an email, and a unique index would fail this migration
--     on live data — dedupe is done in code on ingest.
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ---- channel = 'email' --------------------------------------
ALTER TABLE channel_integrations
  DROP CONSTRAINT IF EXISTS channel_integrations_channel_check;
ALTER TABLE channel_integrations
  ADD CONSTRAINT channel_integrations_channel_check
  CHECK (channel IN ('facebook', 'instagram', 'website', 'tiktok', 'email'));

ALTER TABLE channel_conversations
  DROP CONSTRAINT IF EXISTS channel_conversations_channel_check;
ALTER TABLE channel_conversations
  ADD CONSTRAINT channel_conversations_channel_check
  CHECK (channel IN ('facebook', 'instagram', 'website', 'tiktok', 'email'));

ALTER TABLE channel_messages
  DROP CONSTRAINT IF EXISTS channel_messages_channel_check;
ALTER TABLE channel_messages
  ADD CONSTRAINT channel_messages_channel_check
  CHECK (channel IN ('facebook', 'instagram', 'website', 'tiktok', 'email'));

-- ---- thread/message email columns ---------------------------
ALTER TABLE channel_conversations
  ADD COLUMN IF NOT EXISTS subject TEXT,
  ADD COLUMN IF NOT EXISTS customer_email TEXT;

COMMENT ON COLUMN channel_conversations.subject IS
  'For channel=email: thread subject (latest message subject, Re:/Fwd: kept as received).';
COMMENT ON COLUMN channel_conversations.customer_email IS
  'For channel=email: customer email address (lowercase). external_user_id holds the thread key, not the address.';

ALTER TABLE channel_messages
  ADD COLUMN IF NOT EXISTS subject TEXT,
  ADD COLUMN IF NOT EXISTS email_message_id TEXT,
  ADD COLUMN IF NOT EXISTS in_reply_to TEXT,
  ADD COLUMN IF NOT EXISTS email_from TEXT,
  ADD COLUMN IF NOT EXISTS email_to TEXT;

COMMENT ON COLUMN channel_messages.email_message_id IS
  'For channel=email: RFC 5322 Message-ID (with angle brackets). Threading key; external_message_id holds the provider id (Resend email_id) for webhook dedupe.';
COMMENT ON COLUMN channel_messages.in_reply_to IS
  'For channel=email: In-Reply-To Message-ID this message answers, when known.';

-- Thread lookup by Message-ID on inbound ingest.
CREATE INDEX IF NOT EXISTS idx_channel_messages_email_message_id
  ON channel_messages (account_id, email_message_id)
  WHERE email_message_id IS NOT NULL;

-- Contact lookup/upsert by email (contacts.email exists since 001).
CREATE INDEX IF NOT EXISTS idx_contacts_account_email_lower
  ON contacts (account_id, lower(email))
  WHERE email IS NOT NULL AND email <> '';

-- ---- mailbox settings ---------------------------------------
CREATE TABLE IF NOT EXISTS email_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  -- Reply identity (also the Resend "from").
  from_address TEXT,
  from_name TEXT,
  -- IMAP (inbound fetch is a documented stub for now — config
  -- is stored so the mailbox can be described in one place;
  -- live inbound is the Resend webhook, see feature README).
  imap_host TEXT,
  imap_port INTEGER CHECK (imap_port IS NULL OR (imap_port > 0 AND imap_port < 65536)),
  imap_user TEXT,
  imap_secure BOOLEAN NOT NULL DEFAULT TRUE,
  imap_password_encrypted TEXT,
  -- SMTP (reply sending via the built-in minimal SMTP client).
  smtp_host TEXT,
  smtp_port INTEGER CHECK (smtp_port IS NULL OR (smtp_port > 0 AND smtp_port < 65536)),
  smtp_user TEXT,
  smtp_secure BOOLEAN NOT NULL DEFAULT TRUE,
  smtp_password_encrypted TEXT,
  -- Resend inbound webhook (live-ready inbound path).
  resend_signing_secret_encrypted TEXT,
  resend_api_key_encrypted TEXT,
  last_event_at TIMESTAMPTZ,
  last_event_type TEXT,
  last_sync_at TIMESTAMPTZ,
  last_error TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE email_settings ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON email_settings;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON email_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Owner/admin only (mailbox credentials). Writes go through
-- service-role API routes after requireRole('admin').
DROP POLICY IF EXISTS email_settings_select ON email_settings;
CREATE POLICY email_settings_select ON email_settings
  FOR SELECT USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS email_settings_insert ON email_settings;
CREATE POLICY email_settings_insert ON email_settings
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS email_settings_update ON email_settings;
CREATE POLICY email_settings_update ON email_settings
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS email_settings_delete ON email_settings;
CREATE POLICY email_settings_delete ON email_settings
  FOR DELETE USING (is_account_member(account_id, 'admin'));

-- Explicit grants (082 pattern): authenticated admins may read
-- the SAFE columns only — the four *_encrypted secret columns
-- are service-role only and are never returned by any API.
REVOKE ALL ON TABLE email_settings FROM anon, authenticated;
GRANT SELECT (
  id, account_id, enabled, from_address, from_name,
  imap_host, imap_port, imap_user, imap_secure,
  smtp_host, smtp_port, smtp_user, smtp_secure,
  last_event_at, last_event_type, last_sync_at, last_error,
  created_by, created_at, updated_at
) ON TABLE email_settings TO authenticated;
GRANT ALL ON email_settings TO service_role;
