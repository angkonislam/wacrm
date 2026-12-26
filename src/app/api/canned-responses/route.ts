// [CUSTOM — Angkon's fork]
// Canned responses API: text-kind quick_replies with shortcut +
// usage count. GET lists (most-used first); POST seeds the Bangla+
// English examples when the account has none with shortcuts yet.
// CRUD itself stays in upstream /api/quick-replies + Settings.

import { NextResponse } from "next/server";
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { SEED_CANNED } from "@/features/canned-responses/logic";

const COLUMNS = "id, title, shortcut, content_text, usage_count";

export async function GET() {
  try {
    const { supabase } = await getCurrentAccount();
    const { data, error } = await supabase
      .from("quick_replies")
      .select(COLUMNS)
      .eq("kind", "text")
      .order("usage_count", { ascending: false });
    if (error) {
      // Pre-086 (preview before merge): columns missing → empty list,
      // picker simply shows nothing instead of crashing.
      return NextResponse.json({ canned_responses: [] });
    }
    return NextResponse.json({ canned_responses: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST() {
  let ctx;
  try {
    ctx = await requireRole("agent");
  } catch (err) {
    return toErrorResponse(err);
  }
  const admin = supabaseAdmin();
  const { data: existing } = await admin
    .from("quick_replies")
    .select("shortcut")
    .eq("account_id", ctx.accountId)
    .not("shortcut", "is", null);
  const have = new Set(
    (existing ?? []).map((r) => String(r.shortcut).toLowerCase()),
  );
  const rows = SEED_CANNED.filter((s) => !have.has(s.shortcut)).map(
    (s) => ({
      account_id: ctx.accountId,
      user_id: ctx.userId,
      title: s.title,
      kind: "text",
      content_text: s.content_text,
      shortcut: s.shortcut,
    }),
  );
  if (rows.length === 0) return NextResponse.json({ seeded: 0 });
  const { error } = await admin.from("quick_replies").insert(rows);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ seeded: rows.length });
}
