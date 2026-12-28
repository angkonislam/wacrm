// [CUSTOM — Angkon's fork]
// Role permission switches: 4 roles stay simple (owner/admin/agent/
// viewer); owner/admin can turn OFF a few sensitive agent abilities.
// Defaults preserve pre-feature behaviour (everything agents could do
// stays allowed) — the switches exist so a shop can lock them down.

import { hasMinRole, roleRank, type AccountRole } from "@/lib/auth/roles";

export const PERMISSION_KEYS = [
  "agentBroadcast",
  "agentExport",
  "agentDelete",
  "agentMoney",
] as const;
export type PermissionKey = (typeof PERMISSION_KEYS)[number];
export type RolePermissions = Record<PermissionKey, boolean>;

export const DEFAULT_PERMISSIONS: RolePermissions = {
  agentBroadcast: true,
  agentExport: true,
  agentDelete: true,
  agentMoney: true,
};

/** Merge stored JSON (unknown shape) over defaults; only booleans count. */
export function resolvePermissions(raw: unknown): RolePermissions {
  const out = { ...DEFAULT_PERMISSIONS };
  if (raw && typeof raw === "object") {
    for (const key of PERMISSION_KEYS) {
      const v = (raw as Record<string, unknown>)[key];
      if (typeof v === "boolean") out[key] = v;
    }
  }
  return out;
}

/**
 * Can this role use a switchable capability?
 * owner/admin: always. agent: only if the switch is on.
 * viewer: never (read-only regardless of switches).
 */
export function canUsePermission(
  role: AccountRole,
  perms: RolePermissions,
  key: PermissionKey,
): boolean {
  if (hasMinRole(role, "admin")) return true;
  if (role === "agent") return perms[key];
  return false;
}

/** Roles a user may preview with "View as role" (strictly lower). */
export function viewableRoles(role: AccountRole): AccountRole[] {
  if (!hasMinRole(role, "admin")) return [];
  return (["admin", "agent", "viewer"] as AccountRole[]).filter(
    (r) => roleRank(r) < roleRank(role),
  );
}

export function canViewAs(real: AccountRole, target: AccountRole): boolean {
  return viewableRoles(real).includes(target);
}

/**
 * Sidebar visibility per effective role. Connections + money pages
 * (reports/attribution) are the sensitive ones; everything else is
 * operational and visible to all members (viewer read-only).
 */
export function navVisible(
  href: string,
  role: AccountRole,
  perms: RolePermissions,
): boolean {
  if (href === "/connections") return hasMinRole(role, "admin");
  if (href === "/reports" || href === "/attribution")
    return canUsePermission(role, perms, "agentMoney");
  if (href === "/broadcasts")
    return role !== "viewer" || true; // viewer may look, cannot send
  return true;
}
