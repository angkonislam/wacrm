// [CUSTOM — Angkon's fork]
// Bump usage_count when a canned response is inserted (best-effort;
// the insert itself already happened client-side, never auto-send).

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { isUuid } from "@/lib/api/v1/pagination";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  let ctx;
  try {
    ctx = await requireRole("agent");
  } catch (err) {
    return toErrorResponse(err);
  }
  if (!isUuid(id)) return NextResponse.json({ ok: true });
  const admin = supabaseAdmin();
  const { data } = await admin
    .from("quick_replies")
    .select("usage_count")
    .eq("id", id)
    .eq("account_id", ctx.accountId)
    .maybeSingle();
  if (data) {
    await admin
      .from("quick_replies")
      .update({ usage_count: (data.usage_count ?? 0) + 1 })
      .eq("id", id)
      .eq("account_id", ctx.accountId);
  }
  return NextResponse.json({ ok: true });
}
