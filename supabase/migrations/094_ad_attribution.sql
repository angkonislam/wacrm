-- ============================================================
-- 094_ad_attribution.sql — [CUSTOM — Angkon's fork]
-- Ad Attribution (see CUSTOM-FEATURES.md registry row 30 and
-- src/features/ad-attribution/README.md).
--
-- Migration number pre-allocated across parallel PRs:
-- 087 labels (PR #20), 088 automation (PR #21), 089 reports,
-- 090 email, 091 pwa, 092 ai agent, 093 call centre,
-- 094 ad attribution (this file). Merge in number order.
--
-- What it adds:
--   contacts.attribution JSONB
--     FIRST touch (utm_*, fbclid/gclid/ttclid, landing_page,
--     referrer, captured_via/at). Written once, never
--     overwritten by app code (mergeFirstTouch).
--   orders.attribution JSONB
--     Touch snapshot at order time (Woo meta, manual campaign
--     tag, or inherited contact first-touch).
--   channel_conversations.attribution JSONB
--     First touch for website-widget / comment-to-DM threads
--     before a CRM contact exists.
--   comment_automation_rules.campaign_tag TEXT
--     Optional campaign applied to the contact/conversation a
--     comment-to-DM rule creates/touches.
--   ad_spend
--     Manual ad-spend entries per campaign + period + currency
--     (admin-entered; powers cost-per-delivered + ROAS).
--     Account-scoped RLS: admin+ read/write (spend is
--     sensitive; agents/viewers see the report without spend).
-- Privacy: first-party capture only (own site widget, own Woo
-- orders, staff/rule tags). No cross-site tracking.
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS attribution JSONB;
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS attribution JSONB;
ALTER TABLE channel_conversations
  ADD COLUMN IF NOT EXISTS attribution JSONB;
ALTER TABLE comment_automation_rules
  ADD COLUMN IF NOT EXISTS campaign_tag TEXT;

COMMENT ON COLUMN contacts.attribution IS
  'First-touch ad attribution JSON: utm_source/medium/campaign/content/term, fbclid/gclid/ttclid, landing_page, referrer, captured_via, captured_at. Never overwritten.';
COMMENT ON COLUMN orders.attribution IS
  'Ad attribution snapshot at order time (same JSON shape as contacts.attribution).';
COMMENT ON COLUMN channel_conversations.attribution IS
  'First-touch ad attribution for website/comment threads (same JSON shape).';
COMMENT ON COLUMN comment_automation_rules.campaign_tag IS
  'Optional campaign tag applied (first-touch) to contacts/conversations this rule touches.';

CREATE INDEX IF NOT EXISTS idx_contacts_attribution_campaign
  ON contacts (account_id, (attribution ->> 'utm_campaign'))
  WHERE attribution IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_attribution_campaign
  ON orders (account_id, (attribution ->> 'utm_campaign'), created_at DESC)
  WHERE attribution IS NOT NULL;

CREATE TABLE IF NOT EXISTS ad_spend (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  campaign TEXT NOT NULL CHECK (char_length(trim(campaign)) > 0),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL CHECK (period_end >= period_start),
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'MYR' CHECK (currency ~ '^[A-Z]{3}$'),
  note TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ad_spend_account_campaign
  ON ad_spend (account_id, lower(campaign), currency, period_start DESC);

ALTER TABLE ad_spend ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON ad_spend;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON ad_spend
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- RLS (017 pattern, admin class): owner/admin only, incl. reads —
-- ad spend is business-sensitive. Report metrics without spend
-- remain visible to every member via orders RLS (unchanged).
DROP POLICY IF EXISTS ad_spend_select ON ad_spend;
CREATE POLICY ad_spend_select ON ad_spend FOR SELECT
  USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ad_spend_insert ON ad_spend;
CREATE POLICY ad_spend_insert ON ad_spend FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ad_spend_update ON ad_spend;
CREATE POLICY ad_spend_update ON ad_spend FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ad_spend_delete ON ad_spend;
CREATE POLICY ad_spend_delete ON ad_spend FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- Explicit Data API grants (064 pattern; RLS still applies).
GRANT SELECT, INSERT, UPDATE, DELETE ON ad_spend TO authenticated;
GRANT ALL ON ad_spend TO service_role;
