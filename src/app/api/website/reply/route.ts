// [CUSTOM — Angkon's fork] Phase 2 #3: Website reply API.
// Agent+ replies from the CRM; the visitor sees it in the
// widget on their next poll. No reply window (own website,
// own rules) — but the visitor must return to the site to
// read it, which is why phone capture matters.

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
// [CUSTOM EDIT] Reports: stamp sender_id on agent replies (089).
import { insertChannelAgentMessage } from "@/features/reports/channel-message";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { isMissingChannelTable } from "@/features/website-chat/logic";
// [CUSTOM EDIT] Attachments
import { sanitizeClientAttachments, attachmentPreview } from "@/features/attachments/logic";

export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("agent");
    const body = (await request.json().catch(() => ({}))) as {
      conversationId?: string;
      text?: string;
      attachments?: unknown;
    };
    const text = (body.text ?? "").trim();
    const attachments = sanitizeClientAttachments(body.attachments);
    if (!body.conversationId || (!text && !attachments?.length) || !attachments) {
      return NextResponse.json({ error: "missing_fields" }, { status: 400 });
    }
    const db = supabaseAdmin();
    const { data: conversation, error } = await db
      .from("channel_conversations")
      .select("id")
      .eq("id", body.conversationId)
      .eq("account_id", ctx.accountId)
      .eq("channel", "website")
      .maybeSingle();
    if (error) {
      if (isMissingChannelTable(error)) {
        return NextResponse.json({ error: "pending_migration" }, { status: 503 });
      }
      throw error;
    }
    if (!conversation) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    const { error: insertError } = await insertChannelAgentMessage(db, {
      sender_id: ctx.userId, // [CUSTOM EDIT] per-staff reports (089)
      account_id: ctx.accountId,
      conversation_id: conversation.id,
      channel: "website",
      direction: "outbound",
      sender_type: "agent",
      content_text: text ? text.slice(0, 4000) : null,
      attachments,
      source: "website",
      status: "sent",
    });
    if (insertError) throw insertError;
    await db
      .from("channel_conversations")
      .update({
        last_message_text: (attachmentPreview(text || null, attachments) ?? "").slice(0, 200),
        last_message_at: new Date().toISOString(),
      })
      .eq("id", conversation.id)
      .eq("account_id", ctx.accountId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
