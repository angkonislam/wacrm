// [CUSTOM — Angkon's fork] Phase 2 #4: TikTok reply API.
// Agent+ sends a TikTok DM reply; the 48h window is enforced
// server-side (TikTok policy), the UI only warns. Replies go
// to the stored TikTok conversation_id (migration 084).

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
// [CUSTOM EDIT] Reports: stamp sender_id on agent replies (089).
import { insertChannelAgentMessage } from "@/features/reports/channel-message";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { decrypt } from "@/lib/whatsapp/encryption";
import {
  isMissingChannelTable,
  isWithinReplyWindow,
} from "@/features/tiktok-channel/logic";
import { sendTikTokText, sendTikTokImage } from "@/features/tiktok-channel/api";
// [CUSTOM EDIT] Attachments
import { sanitizeClientAttachments, attachmentPreview } from "@/features/attachments/logic";
import { externalAttachmentUrl } from "@/features/attachments/server";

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
      .select("id, external_user_id, external_conversation_id, last_customer_message_at")
      .eq("id", body.conversationId)
      .eq("account_id", ctx.accountId)
      .eq("channel", "tiktok")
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
    if (!isWithinReplyWindow(conversation.last_customer_message_at as string | null)) {
      return NextResponse.json(
        { error: "outside_48h_window" },
        { status: 422 },
      );
    }

    const { data: integration } = await db
      .from("channel_integrations")
      .select("enabled, external_id, access_token_encrypted")
      .eq("account_id", ctx.accountId)
      .eq("channel", "tiktok")
      .maybeSingle();
    if (
      !integration?.enabled ||
      !integration.access_token_encrypted ||
      !integration.external_id ||
      !conversation.external_conversation_id
    ) {
      return NextResponse.json({ error: "not_connected" }, { status: 409 });
    }

    const token = decrypt(integration.access_token_encrypted as string);
    // [CUSTOM EDIT] Attachments: image send is best-effort on
    // TikTok; on failure fall back to a signed-link text so
    // the customer still receives the file.
    let result = text
      ? await sendTikTokText(token, integration.external_id as string, conversation.external_conversation_id as string, text)
      : { ok: true, messageId: null as string | null, error: null as string | null };
    for (const att of attachments) {
      const url = await externalAttachmentUrl(att, ctx.accountId);
      if (!url) { result = { ok: false, messageId: result.messageId, error: "attachment_unavailable" }; break; }
      let sent = att.kind === "image"
        ? await sendTikTokImage(token, integration.external_id as string, conversation.external_conversation_id as string, url)
        : { ok: false, messageId: null, error: "unsupported" };
      if (!sent.ok) {
        sent = await sendTikTokText(token, integration.external_id as string, conversation.external_conversation_id as string, `📎 ${att.name}: ${url}`);
      }
      if (!sent.ok) { result = sent; break; }
      result = sent;
    }

    await insertChannelAgentMessage(db, {
      sender_id: ctx.userId, // [CUSTOM EDIT] per-staff reports (089)
      account_id: ctx.accountId,
      conversation_id: conversation.id,
      channel: "tiktok",
      direction: "outbound",
      sender_type: "agent",
      content_text: text || null,
      attachments,
      source: "dm",
      external_message_id: result.messageId,
      status: result.ok ? "sent" : "failed",
    });
    if (result.ok) {
      await db
        .from("channel_conversations")
        .update({
          last_message_text: (attachmentPreview(text || null, attachments) ?? "").slice(0, 200),
          last_message_at: new Date().toISOString(),
        })
        .eq("id", conversation.id)
        .eq("account_id", ctx.accountId);
    }

    if (!result.ok) {
      return NextResponse.json(
        { error: "send_failed", detail: result.error },
        { status: 502 },
      );
    }
    return NextResponse.json({ ok: true, messageId: result.messageId });
  } catch (err) {
    return toErrorResponse(err);
  }
}
