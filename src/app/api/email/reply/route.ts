// [CUSTOM — Angkon's fork] Chatwoot-gap #5: Email reply API.
// Agent+ replies from the CRM thread. NOTHING is sent (and no
// message row is stored as sent) until the mailbox is
// configured + enabled: unconfigured -> 409 before any send
// attempt. Send goes via SMTP when fully configured, else the
// Resend API. A failed send is stored with status='failed'
// so the agent sees it in the thread instead of losing it.

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import {
  generateMessageId,
  isMissingEmailTable,
  replySubject,
} from '@/features/email-inbox/logic';
import {
  loadEmailSettings,
  sendEmailReply,
  statusFor,
} from '@/features/email-inbox/sync';
// [CUSTOM EDIT] Attachments
import { sanitizeClientAttachments } from '@/features/attachments/logic';

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');
    const body = (await request.json().catch(() => ({}))) as {
      conversationId?: string;
      text?: string;
      attachments?: unknown;
    };
    const text = (body.text ?? '').trim().slice(0, 20_000);
    const attachments = sanitizeClientAttachments(body.attachments);
    if (!body.conversationId || (!text && !attachments?.length) || !attachments) {
      return NextResponse.json({ error: 'missing_fields' }, { status: 400 });
    }
    const db = supabaseAdmin();

    const { row: settings, error: settingsError } = await loadEmailSettings(
      db,
      ctx.accountId
    );
    if (settingsError) {
      if (isMissingEmailTable(settingsError)) {
        return NextResponse.json(
          { error: 'pending_migration' },
          { status: 503 }
        );
      }
      throw settingsError;
    }
    if (!settings || !settings.enabled || !statusFor(settings).replyReady) {
      return NextResponse.json(
        { error: 'mailbox_not_configured' },
        { status: 409 }
      );
    }

    const { data: conversation, error } = await db
      .from('channel_conversations')
      .select('id, customer_email, subject')
      .eq('id', body.conversationId)
      .eq('account_id', ctx.accountId)
      .eq('channel', 'email')
      .maybeSingle();
    if (error) throw error;
    if (!conversation?.customer_email) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }

    // Threading: answer the last inbound Message-ID, chain refs.
    const { data: history } = await db
      .from('channel_messages')
      .select('direction, email_message_id, in_reply_to')
      .eq('account_id', ctx.accountId)
      .eq('channel', 'email')
      .eq('conversation_id', conversation.id)
      .order('created_at', { ascending: true })
      .limit(100);
    const messageIds = (history ?? [])
      .map((m) => m.email_message_id as string | null)
      .filter((id): id is string => Boolean(id));
    const lastInbound = [...(history ?? [])]
      .reverse()
      .find((m) => m.direction === 'inbound' && m.email_message_id);
    const inReplyTo =
      (lastInbound?.email_message_id as string | undefined) ?? null;
    const subject = replySubject(conversation.subject as string | null);
    const messageId = generateMessageId(settings.from_address ?? '');

    let via: 'smtp' | 'resend';
    let providerId: string | null;
    try {
      ({ via, providerId } = await sendEmailReply(
        settings,
        {
          conversationId: conversation.id as string,
          customerEmail: conversation.customer_email as string,
          subject: conversation.subject as string | null,
          inReplyTo,
          references: messageIds,
        },
        text,
        messageId,
        attachments,
        db
      ));
    } catch (err) {
      const reason =
        err instanceof Error ? err.message.slice(0, 200) : 'send_failed';
      await db.from('channel_messages').insert({
        account_id: ctx.accountId,
        conversation_id: conversation.id,
        channel: 'email',
        direction: 'outbound',
        sender_type: 'agent',
        content_text: text || null,
        attachments,
        source: 'email_reply_failed',
        subject,
        email_message_id: messageId,
        in_reply_to: inReplyTo,
        email_from: settings.from_address,
        email_to: conversation.customer_email,
        status: 'failed',
      });
      await db
        .from('email_settings')
        .update({ last_error: reason, last_event_type: 'reply_failed' })
        .eq('id', settings.id)
        .eq('account_id', ctx.accountId);
      return NextResponse.json(
        { error: 'send_failed', reason },
        { status: 502 }
      );
    }

    const now = new Date().toISOString();
    const { error: insertError } = await db.from('channel_messages').insert({
      account_id: ctx.accountId,
      conversation_id: conversation.id,
      channel: 'email',
      direction: 'outbound',
      sender_type: 'agent',
      content_text: text || null,
      attachments,
      source: via === 'smtp' ? 'email_smtp' : 'email_resend',
      external_message_id: providerId,
      subject,
      email_message_id: messageId,
      in_reply_to: inReplyTo,
      email_from: settings.from_address,
      email_to: conversation.customer_email,
      status: 'sent',
    });
    if (insertError) throw insertError;
    await db
      .from('channel_conversations')
      .update({
        subject,
        last_message_text: text.slice(0, 200),
        last_message_at: now,
        unread_count: 0,
      })
      .eq('id', conversation.id)
      .eq('account_id', ctx.accountId);
    await db
      .from('email_settings')
      .update({
        last_event_at: now,
        last_event_type: 'reply_sent',
        last_error: null,
      })
      .eq('id', settings.id)
      .eq('account_id', ctx.accountId);
    return NextResponse.json({ ok: true, via });
  } catch (err) {
    return toErrorResponse(err);
  }
}
