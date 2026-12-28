// [CUSTOM — Angkon's fork]
import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { resolvePermissions } from "@/features/role-permissions/logic";
import { loadPermissions } from "@/features/role-permissions/server";

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    const { permissions, pendingMigration } = await loadPermissions(ctx);
    return NextResponse.json({
      permissions,
      pendingMigration,
      canEdit: hasMinRole(ctx.role, "admin"),
      role: ctx.role,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(req: Request) {
  try {
    const ctx = await requireRole("admin");
    const body = await req.json().catch(() => ({}));
    const permissions = resolvePermissions(body?.permissions);
    const { error } = await ctx.supabase
      .from("accounts")
      .update({ role_permissions: permissions })
      .eq("id", ctx.accountId);
    if (error) {
      return NextResponse.json(
        { error: "Permissions will activate after merge", pendingMigration: true },
        { status: 503 },
      );
    }
    return NextResponse.json({ permissions });
  } catch (err) {
    return toErrorResponse(err);
  }
}
