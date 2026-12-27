// [CUSTOM — Angkon's fork] Phase 2 #2: Instagram reply API.
// Agent+ sends an Instagram DM reply; the 24h window is enforced
// server-side (Meta policy), the UI only warns.

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
// [CUSTOM EDIT] Reports: stamp sender_id on agent replies (089).
import { insertChannelAgentMessage } from "@/features/reports/channel-message";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { decrypt } from "@/lib/whatsapp/encryption";
import {
  isMissingChannelTable,
  isWithinReplyWindow,
} from "@/features/instagram-channel/logic";
import { sendInstagramText } from "@/features/instagram-channel/graph";

export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("agent");
    const body = (await request.json().catch(() => ({}))) as {
      conversationId?: string;
      text?: string;
    };
    const text = (body.text ?? "").trim();
    if (!body.conversationId || !text) {
      return NextResponse.json({ error: "missing_fields" }, { status: 400 });
    }
    const db = supabaseAdmin();

    const { data: conversation, error } = await db
      .from("channel_conversations")
      .select("id, external_user_id, last_customer_message_at")
      .eq("id", body.conversationId)
      .eq("account_id", ctx.accountId)
      .eq("channel", "instagram")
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
        { error: "outside_24h_window" },
        { status: 422 },
      );
    }

    const { data: integration } = await db
      .from("channel_integrations")
      .select("enabled, access_token_encrypted")
      .eq("account_id", ctx.accountId)
      .eq("channel", "instagram")
      .maybeSingle();
    if (!integration?.enabled || !integration.access_token_encrypted) {
      return NextResponse.json({ error: "not_connected" }, { status: 409 });
    }

    const token = decrypt(integration.access_token_encrypted as string);
    const result = await sendInstagramText(
      token,
      conversation.external_user_id as string,
      text,
    );

    await insertChannelAgentMessage(db, {
      sender_id: ctx.userId, // [CUSTOM EDIT] per-staff reports (089)
      account_id: ctx.accountId,
      conversation_id: conversation.id,
      channel: "instagram",
      direction: "outbound",
      sender_type: "agent",
      content_text: text,
      source: "dm",
      external_message_id: result.messageId,
      status: result.ok ? "sent" : "failed",
    });
    if (result.ok) {
      await db
        .from("channel_conversations")
        .update({
          last_message_text: text.slice(0, 200),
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
