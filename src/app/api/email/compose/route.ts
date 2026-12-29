// [CUSTOM — Angkon's fork] Email compose API.
// Agent+ starts a NEW email thread from the CRM (not only
// replies): pick a contact or type any address, subject +
// body, sent via the configured mailbox (Brevo SMTP when set,
// else Resend) From the saved support address. The outbound
// message is stored as a channel='email' conversation with
// its Message-ID, so the customer's reply threads back into
// the same CRM conversation (In-Reply-To match in ingest).
// Unconfigured mailbox -> 409 before anything is sent/stored.
// Failed send is stored status='failed' like replies.
// GET ?q= searches contacts that have an email address.

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import {
  generateMessageId,
  isMissingEmailTable,
  parseComposeInput,
  threadKeyFor,
} from '@/features/email-inbox/logic';
import {
  loadEmailSettings,
  sendEmailReply,
  statusFor,
  upsertContactByEmail,
} from '@/features/email-inbox/sync';
// [CUSTOM EDIT] Attachments
import { sanitizeClientAttachments } from '@/features/attachments/logic';

export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('agent');
    const q = (new URL(request.url).searchParams.get('q') ?? '')
      .trim()
      .slice(0, 100);
    const db = supabaseAdmin();
    let query = db
      .from('contacts')
      .select('id, name, email')
      .eq('account_id', ctx.accountId)
      .not('email', 'is', null)
      .neq('email', '')
      .order('name', { ascending: true })
      .limit(20);
    if (q) {
      const safe = q.replace(/[%_,()]/g, ' ').trim();
      if (safe) query = query.or(`name.ilike.%${safe}%,email.ilike.%${safe}%`);
    }
    const { data, error } = await query;
    if (error) throw error;
    return NextResponse.json({
      contacts: (data ?? []).filter((c) => c.email),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');
    const body = (await request.json().catch(() => ({}))) as {
      to?: string;
      subject?: string;
      text?: string;
      attachments?: unknown;
    };
    const attachments = sanitizeClientAttachments(body.attachments);
    if (!attachments) {
      return NextResponse.json({ error: 'bad_attachments' }, { status: 400 });
    }
    const parsed = parseComposeInput(body);
    if (!parsed.ok) {
      return NextResponse.json(
        { error: 'invalid_fields', field: parsed.field },
        { status: 400 }
      );
    }
    const { to, subject, text } = parsed.value;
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

    const contactId = await upsertContactByEmail(
      db,
      ctx.accountId,
      settings.created_by,
      to.name,
      to.address
    );
    const threadKey = threadKeyFor(to.address, subject);
    const now = new Date().toISOString();

    // Same recipient + same subject = same thread (ingest key).
    let conversationId: string;
    const { data: existing } = await db
      .from('channel_conversations')
      .select('id')
      .eq('account_id', ctx.accountId)
      .eq('channel', 'email')
      .eq('external_user_id', threadKey)
      .maybeSingle();
    if (existing) {
      conversationId = existing.id as string;
    } else {
      const { data: created, error } = await db
        .from('channel_conversations')
        .insert({
          account_id: ctx.accountId,
          channel: 'email',
          external_user_id: threadKey,
          customer_email: to.address,
          subject,
          contact_id: contactId,
          display_name: to.name ?? to.address,
          status: 'open',
          last_message_text: text.slice(0, 200),
          last_message_at: now,
          unread_count: 0,
        })
        .select('id')
        .single();
      if (error || !created) throw error ?? new Error('conversation_create_failed');
      conversationId = created.id as string;
    }

    const messageId = generateMessageId(settings.from_address ?? '');
    let via: 'smtp' | 'resend';
    let providerId: string | null;
    try {
      ({ via, providerId } = await sendEmailReply(
        settings,
        {
          conversationId,
          customerEmail: to.address,
          subject,
          subjectExact: true,
          inReplyTo: null,
          references: [],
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
        conversation_id: conversationId,
        channel: 'email',
        direction: 'outbound',
        sender_type: 'agent',
        content_text: text,
        attachments,
        source: 'email_compose_failed',
        subject,
        email_message_id: messageId,
        email_from: settings.from_address,
        email_to: to.address,
        status: 'failed',
      });
      await db
        .from('email_settings')
        .update({ last_error: reason, last_event_type: 'compose_failed' })
        .eq('id', settings.id)
        .eq('account_id', ctx.accountId);
      return NextResponse.json(
        { error: 'send_failed', reason, conversationId },
        { status: 502 }
      );
    }

    const { error: insertError } = await db.from('channel_messages').insert({
      account_id: ctx.accountId,
      conversation_id: conversationId,
      channel: 'email',
      direction: 'outbound',
      sender_type: 'agent',
      content_text: text,
      attachments,
      source: via === 'smtp' ? 'email_compose_smtp' : 'email_compose_resend',
      external_message_id: providerId,
      subject,
      email_message_id: messageId,
      email_from: settings.from_address,
      email_to: to.address,
      status: 'sent',
    });
    if (insertError) throw insertError;
    await db
      .from('channel_conversations')
      .update({
        subject,
        customer_email: to.address,
        ...(contactId ? { contact_id: contactId } : {}),
        last_message_text: text.slice(0, 200),
        last_message_at: now,
        unread_count: 0,
      })
      .eq('id', conversationId)
      .eq('account_id', ctx.accountId);
    await db
      .from('email_settings')
      .update({
        last_event_at: now,
        last_event_type: 'compose_sent',
        last_error: null,
      })
      .eq('id', settings.id)
      .eq('account_id', ctx.accountId);
    return NextResponse.json({ ok: true, via, conversationId });
  } catch (err) {
    return toErrorResponse(err);
  }
}
