-- ============================================================
-- 081_backup_export.sql — [CUSTOM — Angkon's fork] Backup /
-- Export (roadmap feature #9; see CUSTOM-FEATURES.md registry
-- and src/features/backup-export/README.md)
--
-- Supabase free plan has NO automatic backups, so the CRM's own
-- one-click export (Settings -> Backup) is the safety net. This
-- table only remembers WHEN the last export happened (one row per
-- account) so the UI can nudge after 7 days. No backup data and
-- no secrets are stored here.
--
-- Patterns follow migration 076: owner/admin RLS, explicit grants,
-- writes via service-role API after requireRole('admin').
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS backup_exports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  last_export_at TIMESTAMPTZ,
  last_export_kind TEXT,
  last_export_counts JSONB,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE backup_exports ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON backup_exports;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON backup_exports
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS backup_exports_select ON backup_exports;
CREATE POLICY backup_exports_select ON backup_exports
  FOR SELECT USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS backup_exports_insert ON backup_exports;
CREATE POLICY backup_exports_insert ON backup_exports
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS backup_exports_update ON backup_exports;
CREATE POLICY backup_exports_update ON backup_exports
  FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS backup_exports_delete ON backup_exports;
CREATE POLICY backup_exports_delete ON backup_exports
  FOR DELETE USING (is_account_member(account_id, 'admin'));

REVOKE ALL ON TABLE backup_exports FROM anon, authenticated;
GRANT SELECT ON TABLE backup_exports TO authenticated;
GRANT ALL ON backup_exports TO service_role;
