// [CUSTOM — Angkon's fork] Phase 2 #3: Website FAQ keyword auto-reply rules API.
// Viewer+ read, owner/admin write. FAQ keyword auto-replies:
// visitor writes "delivery" -> bot answers instantly. Reuses
// comment_automation_rules with channel='website';
// post_id/public_reply_text stay NULL.

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { isMissingChannelTable } from "@/features/website-chat/logic";

export const maxDuration = 30;

const COLUMNS =
  "id, keyword, post_id, dm_reply_text, public_reply_text, enabled, created_at";

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    const { data, error } = await supabaseAdmin()
      .from("comment_automation_rules")
      .select(COLUMNS)
      .eq("account_id", ctx.accountId)
      .eq("channel", "website")
      .order("created_at", { ascending: false });
    if (error) {
      if (isMissingChannelTable(error)) {
        return NextResponse.json({ pendingMigration: true, rules: [] });
      }
      throw error;
    }
    return NextResponse.json({ pendingMigration: false, rules: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const body = (await request.json().catch(() => ({}))) as {
      id?: string;
      keyword?: string;
      dmReplyText?: string;
      enabled?: boolean;
    };
    const keyword = (body.keyword ?? "").trim();
    const dmReplyText = (body.dmReplyText ?? "").trim();
    if (!keyword || !dmReplyText) {
      return NextResponse.json({ error: "missing_fields" }, { status: 400 });
    }
    const db = supabaseAdmin();
    const fields = {
      keyword,
      post_id: null,
      dm_reply_text: dmReplyText,
      public_reply_text: null,
      enabled: body.enabled ?? true,
    };
    const query = body.id
      ? db
          .from("comment_automation_rules")
          .update(fields)
          .eq("id", body.id)
          .eq("account_id", ctx.accountId)
          .select(COLUMNS)
          .single()
      : db
          .from("comment_automation_rules")
          .insert({
            account_id: ctx.accountId,
            channel: "website",
            created_by: ctx.userId,
            ...fields,
          })
          .select(COLUMNS)
          .single();
    const { data, error } = await query;
    if (error) {
      if (isMissingChannelTable(error)) {
        return NextResponse.json({ error: "pending_migration" }, { status: 503 });
      }
      throw error;
    }
    return NextResponse.json({ rule: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const id = new URL(request.url).searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "missing_fields" }, { status: 400 });
    }
    const { error } = await supabaseAdmin()
      .from("comment_automation_rules")
      .delete()
      .eq("id", id)
      .eq("account_id", ctx.accountId);
    if (error) {
      if (isMissingChannelTable(error)) {
        return NextResponse.json({ error: "pending_migration" }, { status: 503 });
      }
      throw error;
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
