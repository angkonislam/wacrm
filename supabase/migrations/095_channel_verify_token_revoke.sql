-- ============================================================
-- 095_channel_verify_token_revoke.sql — [CUSTOM — Angkon's fork]
-- Security fix (cleanup batch): channel_integrations.verify_token
-- was in the authenticated column grant from migration 082.
-- Row Level Security already limited SELECT to owner/admin
-- (channel_integrations_select, is_account_member 'admin'), so
-- ordinary members could not read rows — but the column grant
-- was still wider than needed (defense in depth, same pattern
-- as 074 hiding whatsapp_config.verify_token).
--
-- Nothing breaks: the Facebook/Instagram/TikTok settings APIs
-- are requireRole('admin') and read/write verify_token through
-- the service-role client, and webhook handlers are service
-- role too. No browser code selects this column directly.
-- Idempotent — safe to run multiple times.
-- ============================================================

REVOKE SELECT (verify_token)
  ON TABLE public.channel_integrations
  FROM anon, authenticated;

-- Service role keeps full access (settings + webhook paths).
GRANT ALL ON TABLE public.channel_integrations TO service_role;
