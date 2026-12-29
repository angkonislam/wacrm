// [CUSTOM — Angkon's fork] Phase 2 #3: Website conversations API.
// Viewer+ read; graceful pending-migration state pre-merge.
// page_url = product/page the visitor chatted from.

import { NextResponse } from "next/server";
import { isMissingAttachmentsColumn } from '@/features/attachments/logic';
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { isMissingChannelTable } from "@/features/website-chat/logic";

export const maxDuration = 30;

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    const url = new URL(request.url);
    const conversationId = url.searchParams.get("conversationId");
    const db = supabaseAdmin();

    if (conversationId) {
      let { data, error } = await db
        .from("channel_messages")
        .select(
          "id, direction, sender_type, content_text, attachments, source, post_id, comment_id, status, created_at",
        )
        .eq("account_id", ctx.accountId)
        .eq("channel", "website")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true })
        .limit(500);
      if (error && isMissingAttachmentsColumn(error)) {
        // Migration 098 pending: retry without attachments so
        // the thread still shows its messages.
        ({ data, error } = (await db
          .from('channel_messages')
          .select("id, direction, sender_type, content_text, source, post_id, comment_id, status, created_at")
          .eq('account_id', ctx.accountId)
          .eq('channel', 'website')
          .eq('conversation_id', conversationId)
          .order('created_at', { ascending: true })
          .limit(500)) as typeof data extends never ? never : { data: typeof data; error: typeof error });
      }
      if (error) {
        if (isMissingChannelTable(error)) {
          return NextResponse.json({ pendingMigration: true, messages: [] });
        }
        throw error;
      }
      // Opening the thread clears its unread badge.
      await db
        .from("channel_conversations")
        .update({ unread_count: 0 })
        .eq("id", conversationId)
        .eq("account_id", ctx.accountId);
      return NextResponse.json({ pendingMigration: false, messages: data ?? [] });
    }

    const { data, error } = await db
      .from("channel_conversations")
      .select(
        "id, external_user_id, display_name, contact_id, page_url, status, last_message_text, last_message_at, last_customer_message_at, unread_count, contact:contacts(name, phone, email)",
      )
      .eq("account_id", ctx.accountId)
      .eq("channel", "website")
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(200);
    if (error) {
      if (isMissingChannelTable(error)) {
        return NextResponse.json({ pendingMigration: true, conversations: [] });
      }
      throw error;
    }
    return NextResponse.json({
      pendingMigration: false,
      conversations: data ?? [],
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
