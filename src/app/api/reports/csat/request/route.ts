// [CUSTOM — Angkon's fork]
// CSAT rating-request API (Chatwoot-gap #4).
// POST { channel, conversationId, auto? }
//  - manual (default): agent+ clicked "Ask rating". Creates a
//    one-time token and returns the message text for staff to
//    send/edit — this endpoint itself sends NOTHING.
//  - auto=true: called when a WhatsApp conversation is closed.
//    Sends only if the account toggle is ON (default OFF);
//    otherwise a no-op. WhatsApp only (channel inboxes have no
//    close action yet).

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { sendMessageToConversation } from '@/lib/whatsapp/send-message';
import { isReportChannel } from '@/features/reports/logic';
import {
  createCsatRequest,
  isCsatAutoSendEnabled,
} from '@/features/reports/csat';

export const maxDuration = 30;

function ratingMessage(url: string): string {
  return (
    `Thank you for chatting with us! How was our service? ` +
    `Please rate us 1-5 here: ${url} ` +
    `or simply reply with a number from 1 to 5.`
  );
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');
    const body = (await request.json().catch(() => ({}))) as {
      channel?: string;
      conversationId?: string;
      auto?: boolean;
    };
    if (!isReportChannel(body.channel) || !body.conversationId) {
      return NextResponse.json({ error: 'missing_fields' }, { status: 400 });
    }
    const channel = body.channel;
    const db = supabaseAdmin();

    if (body.auto) {
      if (channel !== 'whatsapp') {
        return NextResponse.json({ ok: true, autoSent: false });
      }
      const enabled = await isCsatAutoSendEnabled(db, ctx.accountId);
      if (!enabled) return NextResponse.json({ ok: true, autoSent: false });
    }

    // Validate the conversation belongs to this account (+ get
    // the contact link for the request row).
    let contactId: string | null = null;
    if (channel === 'whatsapp') {
      const { data } = await db
        .from('conversations')
        .select('id, contact_id')
        .eq('id', body.conversationId)
        .eq('account_id', ctx.accountId)
        .maybeSingle();
      if (!data)
        return NextResponse.json({ error: 'not_found' }, { status: 404 });
      contactId = (data.contact_id as string | null) ?? null;
    } else {
      const { data } = await db
        .from('channel_conversations')
        .select('id, contact_id')
        .eq('id', body.conversationId)
        .eq('account_id', ctx.accountId)
        .eq('channel', channel)
        .maybeSingle();
      if (!data)
        return NextResponse.json({ error: 'not_found' }, { status: 404 });
      contactId = (data.contact_id as string | null) ?? null;
    }

    const created = await createCsatRequest(db, {
      accountId: ctx.accountId,
      channel,
      conversationId: channel === 'whatsapp' ? body.conversationId : null,
      channelConversationId:
        channel === 'whatsapp' ? null : body.conversationId,
      contactId,
      requestedBy: ctx.userId,
      source: body.auto ? 'auto' : 'manual',
    });
    if (!created) {
      return NextResponse.json({ error: 'pending_migration' }, { status: 503 });
    }

    const origin =
      process.env.NEXT_PUBLIC_SITE_URL?.trim() || new URL(request.url).origin;
    const url = `${origin.replace(/\/$/, '')}/rate/${created.token}`;
    const message = ratingMessage(url);

    if (body.auto) {
      try {
        await sendMessageToConversation(db, ctx.accountId, {
          conversationId: body.conversationId,
          messageType: 'text',
          contentText: message,
          senderId: ctx.userId,
        });
        return NextResponse.json({ ok: true, autoSent: true });
      } catch (err) {
        // e.g. outside the 24h window / WhatsApp not connected:
        // the request stays pending (keyword/link still work if
        // staff send it manually), closing never fails.
        console.error('[csat auto-send] failed:', err);
        return NextResponse.json({ ok: true, autoSent: false });
      }
    }

    return NextResponse.json({
      ok: true,
      url,
      message,
      expiresAt: created.expiresAt,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
