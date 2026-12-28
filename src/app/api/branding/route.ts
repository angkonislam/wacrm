// [CUSTOM — Angkon's fork]
// Company branding API.
//   GET  -> this account's branding + canEdit (viewer+ read).
//           Pre-096: pendingMigration true + empty branding, so the
//           UI shows defaults instead of crashing.
//   PUT  { name, logo } -> owner/admin only. Empty name/logo resets
//           that field to the shipped default.

import { NextResponse } from "next/server";
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  EMPTY_BRANDING,
  isMissingBrandingColumns,
  validateBrandingInput,
} from "@/features/branding/logic";

export const maxDuration = 30;

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const { data, error } = await supabaseAdmin()
      .from("accounts")
      .select("brand_name, brand_logo")
      .eq("id", ctx.accountId)
      .maybeSingle();
    if (error) {
      if (isMissingBrandingColumns(error)) {
        return NextResponse.json({
          pendingMigration: true,
          branding: EMPTY_BRANDING,
          canEdit: hasMinRole(ctx.role, "admin"),
        });
      }
      throw error;
    }
    return NextResponse.json({
      pendingMigration: false,
      branding: {
        name: (data?.brand_name as string | null) ?? "",
        logo: (data?.brand_logo as string | null) ?? "",
      },
      canEdit: hasMinRole(ctx.role, "admin"),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const body = (await request.json().catch(() => ({}))) as {
      name?: unknown;
      logo?: unknown;
    };
    const validated = validateBrandingInput(body);
    if (!validated.ok) {
      return NextResponse.json(
        { error: validated.error },
        { status: 400 },
      );
    }
    const { error } = await supabaseAdmin()
      .from("accounts")
      .update({
        brand_name: validated.value.name || null,
        brand_logo: validated.value.logo || null,
      })
      .eq("id", ctx.accountId);
    if (error) {
      if (isMissingBrandingColumns(error)) {
        return NextResponse.json(
          { error: "pending-migration" },
          { status: 503 },
        );
      }
      throw error;
    }
    return NextResponse.json({ branding: validated.value });
  } catch (err) {
    return toErrorResponse(err);
  }
}
