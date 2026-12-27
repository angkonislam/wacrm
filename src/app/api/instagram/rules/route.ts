// [CUSTOM — Angkon's fork] Phase 2 #2: Instagram comment automation rules API.
// Viewer+ read, owner/admin write (rules send messages as the Page).

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { isMissingAttribution } from "@/features/ad-attribution/logic"; // [CUSTOM EDIT] Ad Attribution
import { isMissingChannelTable } from "@/features/instagram-channel/logic";

export const maxDuration = 30;

// [CUSTOM EDIT] Ad Attribution: campaign_tag (migration 094).
const COLUMNS =
  "id, keyword, post_id, dm_reply_text, public_reply_text, enabled, campaign_tag, created_at";
const COLUMNS_PRE_094 =
  "id, keyword, post_id, dm_reply_text, public_reply_text, enabled, created_at";

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    let { data, error } = await supabaseAdmin()
      .from("comment_automation_rules")
      .select(COLUMNS)
      .eq("account_id", ctx.accountId)
      .eq("channel", "instagram")
      .order("created_at", { ascending: false });
    if (error && isMissingAttribution(error)) {
      // Pre-094 preview: rules still list, campaign tag absent.
      ({ data, error } = (await supabaseAdmin()
        .from("comment_automation_rules")
        .select(COLUMNS_PRE_094)
        .eq("account_id", ctx.accountId)
        .eq("channel", "instagram")
        .order("created_at", { ascending: false })) as unknown as {
        data: typeof data;
        error: typeof error;
      });
    }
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
      postId?: string;
      dmReplyText?: string;
      publicReplyText?: string;
      enabled?: boolean;
      campaignTag?: string; // [CUSTOM EDIT] Ad Attribution
    };
    const keyword = (body.keyword ?? "").trim();
    const dmReplyText = (body.dmReplyText ?? "").trim();
    if (!keyword || !dmReplyText) {
      return NextResponse.json({ error: "missing_fields" }, { status: 400 });
    }
    const db = supabaseAdmin();
    const fields = {
      keyword,
      post_id: (body.postId ?? "").trim() || null,
      dm_reply_text: dmReplyText,
      public_reply_text: (body.publicReplyText ?? "").trim() || null,
      enabled: body.enabled ?? true,
      // [CUSTOM EDIT] Ad Attribution campaign tag.
      campaign_tag: (body.campaignTag ?? "").trim().slice(0, 200) || null,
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
            channel: "instagram",
            created_by: ctx.userId,
            ...fields,
          })
          .select(COLUMNS)
          .single();
    let { data, error } = await query;
    if (error && isMissingAttribution(error)) {
      // Pre-094: save the rule without the campaign tag.
      const { campaign_tag: _dropped, ...preFields } = fields;
      void _dropped;
      const retry = body.id
        ? db
            .from("comment_automation_rules")
            .update(preFields)
            .eq("id", body.id)
            .eq("account_id", ctx.accountId)
            .select(COLUMNS_PRE_094)
            .single()
        : db
            .from("comment_automation_rules")
            .insert({
              account_id: ctx.accountId,
              channel: "instagram",
              created_by: ctx.userId,
              ...preFields,
            })
            .select(COLUMNS_PRE_094)
            .single();
      ({ data, error } = (await retry) as unknown as {
        data: typeof data;
        error: typeof error;
      });
    }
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
