-- ============================================================
-- 079_contact_opt_in.sql — [CUSTOM — Angkon's fork] Opt-in/
-- Opt-out (roadmap feature #6; see CUSTOM-FEATURES.md registry
-- and src/features/opt-in-out/README.md)
--
-- Marketing consent on contacts: unknown / opted_in / opted_out,
-- with when + how consent was given (manual/import/keyword/
-- order/website) and why they opted out. Opted-out contacts are
-- always excluded from marketing broadcasts by the app
-- (src/lib/broadcast-audience.ts); utility/service messages are
-- not blocked. Existing contacts default to 'unknown' — buying
-- something (order/WooCommerce) is NOT marketing consent.
--
-- No new table, so RLS is unchanged: contacts policies from 017
-- already apply (viewer reads, agent+ writes). Idempotent.
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS marketing_opt_in TEXT NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS opt_in_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS opt_out_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS opt_in_source TEXT,
  ADD COLUMN IF NOT EXISTS opt_out_reason TEXT;

ALTER TABLE contacts
  DROP CONSTRAINT IF EXISTS contacts_marketing_opt_in_check;
ALTER TABLE contacts
  ADD CONSTRAINT contacts_marketing_opt_in_check
  CHECK (marketing_opt_in IN ('unknown', 'opted_in', 'opted_out'));

ALTER TABLE contacts
  DROP CONSTRAINT IF EXISTS contacts_opt_in_source_check;
ALTER TABLE contacts
  ADD CONSTRAINT contacts_opt_in_source_check
  CHECK (
    opt_in_source IS NULL
    OR opt_in_source IN ('manual', 'import', 'keyword', 'order', 'website')
  );

COMMENT ON COLUMN contacts.marketing_opt_in IS 'Marketing consent: unknown/opted_in/opted_out. Opted-out contacts are excluded from marketing broadcasts.';
COMMENT ON COLUMN contacts.opt_in_source IS 'How consent was given: manual/import/keyword/order/website';
COMMENT ON COLUMN contacts.opt_out_reason IS 'Why they opted out (e.g. keyword STOP, manual)';

-- Broadcast audience + contacts filter/stats look contacts up by
-- account + consent status.
CREATE INDEX IF NOT EXISTS idx_contacts_account_marketing_opt_in
  ON contacts(account_id, marketing_opt_in);
