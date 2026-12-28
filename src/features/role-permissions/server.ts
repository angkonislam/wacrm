// [CUSTOM — Angkon's fork]
// Server-side enforcement for permission switches. UI hiding alone is
// not enforcement: sensitive API routes call assertPermission().
import { ForbiddenError, type AccountContext } from "@/lib/auth/account";
import {
  canUsePermission,
  resolvePermissions,
  type PermissionKey,
  type RolePermissions,
} from "./logic";

export async function loadPermissions(
  ctx: AccountContext,
): Promise<{ permissions: RolePermissions; pendingMigration: boolean }> {
  const { data, error } = await ctx.supabase
    .from("accounts")
    .select("role_permissions")
    .eq("id", ctx.accountId)
    .maybeSingle();
  if (error) {
    // Pre-097 (preview): column missing -> defaults, never crash.
    return { permissions: resolvePermissions(null), pendingMigration: true };
  }
  return {
    permissions: resolvePermissions(
      (data as { role_permissions?: unknown } | null)?.role_permissions,
    ),
    pendingMigration: false,
  };
}

export async function assertPermission(
  ctx: AccountContext,
  key: PermissionKey,
): Promise<void> {
  const { permissions } = await loadPermissions(ctx);
  if (!canUsePermission(ctx.role, permissions, key)) {
    throw new ForbiddenError("This action is turned off for your role");
  }
}
