// [CUSTOM — Angkon's fork] Phase 2 #2: Instagram conversations API.
// Viewer+ read; graceful pending-migration state pre-merge.

import { NextResponse } from "next/server";
import { isMissingAttachmentsColumn } from '@/features/attachments/logic';
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { fetchChannelConversations } from "@/features/conversation-actions/server";
import { isMissingChannelTable } from "@/features/instagram-channel/logic";
// [CUSTOM EDIT] Meta profile: lazy name/avatar backfill.
import { backfillMissingProfiles } from "@/features/meta-profile/server";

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
          "id, direction, sender_type, content_text, attachments, source, post_id, comment_id, status, error_detail, created_at",
        )
        .eq("account_id", ctx.accountId)
        .eq("channel", "instagram")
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
          .eq('channel', 'instagram')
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

    const listSelect =
      "id, external_user_id, display_name, avatar_url, external_username, source_kind, contact_id, status, last_message_text, last_message_at, last_customer_message_at, unread_count, contact:contacts(name, phone, email)";
    let { data, error } = await fetchChannelConversations(
      db, ctx.accountId, "instagram", listSelect,
      url.searchParams.get("archived") === "1",
    );
    if (error && /avatar_url|external_username|source_kind/.test(error.message ?? "")) {
      // Pre-103 database: old column set.
      ({ data, error } = await fetchChannelConversations(
        db, ctx.accountId, "instagram",
        "id, external_user_id, display_name, status, last_message_text, last_message_at, last_customer_message_at, unread_count, contact:contacts(name, phone, email)",
        url.searchParams.get("archived") === "1",
      ));
    }
    if (!error && data?.length) {
      // Heal old threads (raw ID as name) on inbox load.
      const changed = await backfillMissingProfiles(
        db, ctx.accountId, "instagram",
        data as unknown as Array<{ id: string; external_user_id: string; display_name: string | null; contact_id?: string | null }>,
      );
      if (changed) {
        ({ data, error } = await fetchChannelConversations(
          db, ctx.accountId, "instagram", listSelect,
          url.searchParams.get("archived") === "1",
        ));
      }
    }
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
