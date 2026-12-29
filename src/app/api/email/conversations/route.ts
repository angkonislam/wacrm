// [CUSTOM — Angkon's fork] Chatwoot-gap #5: Email threads API.
// Viewer+ read (viewer is read-only: opening a thread only
// clears the unread badge for agent+). Includes mailbox
// enabled/configured booleans so the page can explain why
// replies are blocked — never any secret or config detail.
// Graceful pending-migration state pre-090.

import { NextResponse } from 'next/server';
import { extractAttachmentsTrailer, isMissingAttachmentsColumn } from '@/features/attachments/logic';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { isMissingEmailTable } from '@/features/email-inbox/logic';
import { loadEmailSettings, statusFor } from '@/features/email-inbox/sync';

export const maxDuration = 30;

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('viewer');
    const url = new URL(request.url);
    const conversationId = url.searchParams.get('conversationId');
    const db = supabaseAdmin();

    const { row: settings, error: settingsError } = await loadEmailSettings(
      db,
      ctx.accountId
    );
    if (settingsError && isMissingEmailTable(settingsError)) {
      return NextResponse.json({
        pendingMigration: true,
        mailbox: { enabled: false, replyReady: false, inboundReady: false },
        conversations: [],
        messages: [],
      });
    }
    const status = statusFor(settings);
    const mailbox = {
      enabled: Boolean(settings?.enabled),
      replyReady: status.replyReady,
      inboundReady: status.inboundReady,
    };

    if (conversationId) {
      let { data, error } = await db
        .from('channel_messages')
        .select(
          'id, direction, sender_type, content_text, attachments, source, subject, email_from, email_to, status, created_at'
        )
        .eq('account_id', ctx.accountId)
        .eq('channel', 'email')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: true })
        .limit(500);
      if (error && isMissingAttachmentsColumn(error)) {
        // Migration 098 pending: retry without attachments so
        // the thread still shows its messages.
        ({ data, error } = (await db
          .from('channel_messages')
          .select('id, direction, sender_type, content_text, source, subject, email_from, email_to, status, created_at')
          .eq('account_id', ctx.accountId)
          .eq('channel', 'email')
          .eq('conversation_id', conversationId)
          .order('created_at', { ascending: true })
          .limit(500)) as typeof data extends never ? never : { data: typeof data; error: typeof error });
      }
      if (error) {
        if (isMissingEmailTable(error)) {
          return NextResponse.json({
            pendingMigration: true,
            mailbox,
            messages: [],
          });
        }
        throw error;
      }
      if (ctx.role !== 'viewer') {
        await db
          .from('channel_conversations')
          .update({ unread_count: 0 })
          .eq('id', conversationId)
          .eq('account_id', ctx.accountId)
          .eq('channel', 'email');
      }
      return NextResponse.json({
        pendingMigration: false,
        mailbox,
        messages: (data ?? []).map((m: Record<string, unknown>) => {
          const ex = extractAttachmentsTrailer(typeof m.content_text === 'string' ? m.content_text : null);
          return { ...m, content_text: ex.text, attachments: Array.isArray(m.attachments) && m.attachments.length ? m.attachments : ex.attachments };
        }),
      });
    }

    const { data, error } = await db
      .from('channel_conversations')
      .select(
        'id, external_user_id, customer_email, subject, display_name, contact_id, status, last_message_text, last_message_at, last_customer_message_at, unread_count, contact:contacts(name, phone, email)'
      )
      .eq('account_id', ctx.accountId)
      .eq('channel', 'email')
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(200);
    if (error) {
      if (isMissingEmailTable(error)) {
        return NextResponse.json({
          pendingMigration: true,
          mailbox,
          conversations: [],
        });
      }
      throw error;
    }
    return NextResponse.json({
      pendingMigration: false,
      mailbox,
      conversations: data ?? [],
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
