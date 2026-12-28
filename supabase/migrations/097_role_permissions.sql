-- [CUSTOM — Angkon's fork] 097: role permission switches.
-- accounts.role_permissions JSONB; missing key = default ON (preserves
-- pre-feature behaviour). Delete policies for contacts/orders/
-- broadcasts now honour the agentDelete switch at the DATABASE level:
-- admin+ always, agent only when the switch is on, viewer never.

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS role_permissions JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION account_agent_permission(
  target_account_id UUID,
  perm_key TEXT
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT (a.role_permissions ->> perm_key)::boolean
     FROM accounts a WHERE a.id = target_account_id),
    TRUE
  );
$$;

-- contacts delete
DROP POLICY IF EXISTS contacts_delete ON contacts;
CREATE POLICY contacts_delete ON contacts FOR DELETE USING (
  is_account_member(account_id, 'admin')
  OR (is_account_member(account_id, 'agent')
      AND account_agent_permission(account_id, 'agentDelete'))
);

-- broadcasts delete
DROP POLICY IF EXISTS broadcasts_delete ON broadcasts;
CREATE POLICY broadcasts_delete ON broadcasts FOR DELETE USING (
  is_account_member(account_id, 'admin')
  OR (is_account_member(account_id, 'agent')
      AND account_agent_permission(account_id, 'agentDelete'))
);

-- orders delete (policy from 075)
DROP POLICY IF EXISTS orders_delete ON orders;
CREATE POLICY orders_delete ON orders FOR DELETE USING (
  is_account_member(account_id, 'admin')
  OR (is_account_member(account_id, 'agent')
      AND account_agent_permission(account_id, 'agentDelete'))
);
