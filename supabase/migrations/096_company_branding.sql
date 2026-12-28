-- ============================================================
-- 096_company_branding.sql — [CUSTOM — Angkon's fork]
-- Customizable company branding: the software is not hard-coded
-- to one company. Owner/admin sets company name + logo in
-- Settings → Branding (editable any time); sidebar corner, auth
-- pages, browser tab title and favicon read these values.
-- NULL/empty = shipped defaults (Miya'R Dokan + /logo-icon.svg).
--
-- Logo is a validated data URL (png/jpeg/webp/svg, <=256KB file)
-- or an https URL — no storage bucket needed, renders signed-out
-- on the login page, lightweight on shared hosting. Validation
-- lives in src/features/branding/logic.ts; length checks here are
-- the second lock.
--
-- RLS: no change needed. accounts_select lets members read,
-- accounts_update lets admins+ update (migration 017) — exactly
-- the branding permission split. Writes also go through the
-- role-checked /api/branding route.
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS brand_name TEXT
    CHECK (brand_name IS NULL OR char_length(btrim(brand_name)) <= 80),
  ADD COLUMN IF NOT EXISTS brand_logo TEXT
    CHECK (brand_logo IS NULL OR char_length(brand_logo) <= 400000);
