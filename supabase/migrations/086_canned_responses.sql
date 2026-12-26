-- [CUSTOM — Angkon's fork]
-- 086_canned_responses.sql
-- Canned Responses (Chatwoot-gap #1): extend upstream quick_replies
-- (035) with a "/shortcut" and usage count instead of duplicating a
-- canned_responses table. Text-kind rows are the canned responses;
-- interactive rows keep shortcut NULL.

ALTER TABLE quick_replies
  ADD COLUMN IF NOT EXISTS shortcut TEXT,
  ADD COLUMN IF NOT EXISTS usage_count INTEGER NOT NULL DEFAULT 0;

-- One shortcut per account (case-insensitive); NULLs unrestricted.
CREATE UNIQUE INDEX IF NOT EXISTS idx_quick_replies_account_shortcut
  ON quick_replies (account_id, lower(shortcut))
  WHERE shortcut IS NOT NULL;
