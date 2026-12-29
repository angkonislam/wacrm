// [CUSTOM — Angkon's fork] Chatwoot-gap #5: Email inbox.
// Server-side helpers (service role, every query account-
// scoped): mailbox settings load, Resend body fetch + send,
// inbound ingest with Message-ID threading, contact upsert
// by email. Secrets are decrypted only here / in API routes
// at the moment of use and never returned to the client.

import type { SupabaseClient } from '@supabase/supabase-js';
import { decrypt } from '@/lib/whatsapp/encryption';
import {
  extractThreadRefs,
  formatFromHeader,
  htmlToText,
  mailboxStatus,
  maskSecret,
  parseEmailAddress,
  replySubject,
  threadKeyFor,
  type MailboxStatus,
  type OutboundEmail,
  type BrevoInboundEmail,
  type ResendInboundEvent,
} from './logic';
import { sendViaSmtp } from './smtp';
// [CUSTOM EDIT] Attachments
import {
  storeAttachmentBytes,
  readAttachmentBytes,
} from '@/features/attachments/server';
import {
  coerceAttachments,
  embedAttachmentsTrailer,
  kindFromMime,
  type ChannelAttachment,
} from '@/features/attachments/logic';
import type { InboundEmailAttachment } from './logic';

export interface EmailSettingsRow {
  id: string;
  account_id: string;
  enabled: boolean;
  from_address: string | null;
  from_name: string | null;
  smtp_host: string | null;
  smtp_port: number | null;
  smtp_user: string | null;
  smtp_secure: boolean;
  smtp_password_encrypted: string | null;
  resend_signing_secret_encrypted: string | null;
  resend_api_key_encrypted: string | null;
  last_event_at: string | null;
  last_event_type: string | null;
  last_error: string | null;
  created_by: string | null;
}

// NOTE (2026-12-27): migration 090's imap_host / imap_port /
// imap_user / imap_secure / imap_password_encrypted / last_sync_at
// columns still exist in the DB but are deliberately NOT selected,
// read or written anymore — IMAP sync was never implemented, so
// the stored-password stub was removed (settings save wipes any
// previously saved imap_password_encrypted). Columns are left in
// place rather than dropped by a new migration; drop them later
// only with a dedicated migration if ever wanted.
export const EMAIL_SETTINGS_COLUMNS =
  'id, account_id, enabled, from_address, from_name, smtp_host, smtp_port, smtp_user, smtp_secure, smtp_password_encrypted, resend_signing_secret_encrypted, resend_api_key_encrypted, last_event_at, last_event_type, last_error, created_by';

export async function loadEmailSettings(
  db: SupabaseClient,
  accountId: string
): Promise<{ row: EmailSettingsRow | null; error: unknown }> {
  const { data, error } = await db
    .from('email_settings')
    .select(EMAIL_SETTINGS_COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle();
  return { row: (data as EmailSettingsRow | null) ?? null, error };
}

/** Resend API key: saved (encrypted) wins, else RESEND_API_KEY env. */
export function resendApiKey(row: EmailSettingsRow | null): string | null {
  if (row?.resend_api_key_encrypted) {
    try {
      return decrypt(row.resend_api_key_encrypted);
    } catch {
      return null;
    }
  }
  return process.env.RESEND_API_KEY?.trim() || null;
}

export function statusFor(row: EmailSettingsRow | null): MailboxStatus {
  return mailboxStatus({
    enabled: Boolean(row?.enabled),
    fromAddress: row?.from_address ?? null,
    smtpHost: row?.smtp_host ?? null,
    smtpUser: row?.smtp_user ?? null,
    hasSmtpPassword: Boolean(row?.smtp_password_encrypted),
    hasResendSigningSecret: Boolean(row?.resend_signing_secret_encrypted),
    hasResendApiKey: Boolean(
      row?.resend_api_key_encrypted || process.env.RESEND_API_KEY?.trim()
    ),
  });
}

/**
 * Client-safe settings shape: config + has-secret booleans +
 * fixed masks. Plaintext AND ciphertext never leave the server.
 */
export function presentEmailSettings(
  request: Request,
  accountId: string,
  row: EmailSettingsRow | null,
  pendingMigration = false
) {
  const base = (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || new URL(request.url).origin
  ).replace(/\/$/, '');
  const status = statusFor(row);
  return {
    pendingMigration,
    webhookUrl: `${base}/api/email/webhook/${accountId}`,
    brevoWebhookUrl: `${base}/api/email/webhook/${accountId}?provider=brevo`,
    brevoConfigured: Boolean(process.env.BREVO_INBOUND_SECRET?.trim()),
    enabled: row?.enabled ?? false,
    fromAddress: row?.from_address ?? '',
    fromName: row?.from_name ?? '',
    smtp: {
      host: row?.smtp_host ?? '',
      port: row?.smtp_port ?? 465,
      user: row?.smtp_user ?? '',
      secure: row?.smtp_secure ?? true,
      hasPassword: Boolean(row?.smtp_password_encrypted),
      passwordMask: maskSecret(row?.smtp_password_encrypted),
    },
    resend: {
      hasSigningSecret: Boolean(row?.resend_signing_secret_encrypted),
      signingSecretMask: maskSecret(row?.resend_signing_secret_encrypted),
      hasApiKey: Boolean(row?.resend_api_key_encrypted),
      apiKeyMask: maskSecret(row?.resend_api_key_encrypted),
      apiKeyFromEnv: Boolean(process.env.RESEND_API_KEY?.trim()),
    },
    status,
    lastEventAt: row?.last_event_at ?? null,
    lastEventType: row?.last_event_type ?? null,
    lastError: row?.last_error ?? null,
  };
}

// ------------------------------------------------------------
// Contact upsert by email
// ------------------------------------------------------------

/**
 * Find-or-create a CRM contact by email address (contacts.email
 * exists since migration 001; 090 adds the lower(email) index).
 * Email-only contacts get phone '' (Instagram/TikTok precedent)
 * so WhatsApp broadcast never sees a fake number.
 */
export async function upsertContactByEmail(
  db: SupabaseClient,
  accountId: string,
  createdBy: string | null,
  name: string | null,
  address: string
): Promise<string | null> {
  const email = address.trim().toLowerCase();
  // ilike with %/_ escaped = case-insensitive exact match.
  const pattern = email.replace(/[%_\\]/g, '\\$&');
  const { data: existing } = await db
    .from('contacts')
    .select('id, name, email')
    .eq('account_id', accountId)
    .ilike('email', pattern)
    .limit(1)
    .maybeSingle();
  if (existing) {
    if (name && !existing.name) {
      await db
        .from('contacts')
        .update({ name })
        .eq('id', existing.id)
        .eq('account_id', accountId);
    }
    return existing.id as string;
  }

  let userId = createdBy;
  if (!userId) {
    const { data: owner } = await db
      .from('profiles')
      .select('id')
      .eq('account_id', accountId)
      .eq('account_role', 'owner')
      .limit(1)
      .maybeSingle();
    userId = (owner?.id as string | undefined) ?? null;
  }
  if (!userId) return null;
  const { data: inserted, error } = await db
    .from('contacts')
    .insert({
      user_id: userId,
      account_id: accountId,
      name: name || null,
      phone: '',
      email,
    })
    .select('id')
    .single();
  if (error || !inserted) return null;
  return inserted.id as string;
}

// ------------------------------------------------------------
// Resend API: fetch received body, send reply
// ------------------------------------------------------------

export interface FetchedEmail {
  text: string | null;
  headers: unknown;
  subject: string | null;
  attachments?: InboundEmailAttachment[];
}

/**
 * The webhook is metadata-only; the body/headers come from
 * GET /emails/receiving/{id} (needs a Full-access API key).
 * Returns null on any failure — ingest still stores the
 * metadata so the email is visible, marked body-not-fetched.
 */
export async function fetchResendEmail(
  apiKey: string,
  emailId: string
): Promise<FetchedEmail | null> {
  try {
    const res = await fetch(
      `https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`,
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    const text =
      typeof data.text === 'string' && data.text.trim()
        ? data.text
        : typeof data.html === 'string' && data.html.trim()
          ? htmlToText(data.html)
          : null;
    return {
      text: text ? text.slice(0, 50_000) : null,
      headers: data.headers ?? null,
      subject: typeof data.subject === 'string' ? data.subject : null,
      attachments: Array.isArray(data.attachments)
        ? (data.attachments as Record<string, unknown>[]).map((a) => ({
            name: String(a.filename ?? a.name ?? 'attachment').slice(0, 200),
            mime: String(a.content_type ?? a.mime ?? 'application/octet-stream'),
            size: typeof a.size === 'number' ? a.size : null,
            downloadToken: typeof a.id === 'string' ? a.id : null,
            downloadUrl:
              typeof a.download_url === 'string' ? a.download_url : null,
          }))
        : [],
    };
  } catch {
    return null;
  }
}

export async function sendViaResend(
  apiKey: string,
  email: OutboundEmail
): Promise<string | null> {
  const headers: Record<string, string> = {
    'Message-ID': email.messageId,
  };
  if (email.inReplyTo) headers['In-Reply-To'] = email.inReplyTo;
  const refs = [
    ...new Set([
      ...email.references,
      ...(email.inReplyTo ? [email.inReplyTo] : []),
    ]),
  ];
  if (refs.length) headers['References'] = refs.join(' ');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: formatFromHeader(email.fromName, email.fromAddress),
      to: [email.toAddress],
      subject: email.subject,
      text: email.text,
      headers,
      // [CUSTOM EDIT] Attachments via Resend API.
      ...(email.attachments?.length
        ? {
            attachments: email.attachments.map((a) => ({
              filename: a.name,
              content: a.content.toString('base64'),
              content_type: a.mime,
            })),
          }
        : {}),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 200);
    throw new Error(`resend_rejected_${res.status}: ${detail}`);
  }
  const data = (await res.json().catch(() => ({}))) as { id?: string };
  return data.id ?? null;
}

// ------------------------------------------------------------
// Inbound ingest (Resend + Brevo webhooks)
// ------------------------------------------------------------

export interface IngestResult {
  conversationId: string;
  duplicate: boolean;
  bodyFetched: boolean;
}

/**
 * Store one inbound email as a channel='email' thread message.
 * Threading: In-Reply-To/References Message-IDs first, then
 * sender+normalized-subject key. Dedupe: provider email_id in
 * external_message_id (082 unique index) — webhook retries
 * are safe.
 */
export async function ingestInboundEmail(
  db: SupabaseClient,
  settings: EmailSettingsRow,
  event: ResendInboundEvent | BrevoInboundEmail,
  fetched: FetchedEmail | null
): Promise<IngestResult> {
  const accountId = settings.account_id;
  const sender = event.from;
  if (!sender) throw new Error('missing_sender');
  const now = new Date().toISOString();
  const refs = extractThreadRefs(fetched?.headers);
  const messageId = refs.messageId ?? event.messageId;
  const subject = fetched?.subject?.trim() || event.subject;

  // Dedupe on provider id before doing any work.
  const { data: dupe } = await db
    .from('channel_messages')
    .select('id, conversation_id')
    .eq('account_id', accountId)
    .eq('channel', 'email')
    .eq('external_message_id', event.emailId)
    .maybeSingle();
  if (dupe) {
    return {
      conversationId: dupe.conversation_id as string,
      duplicate: true,
      bodyFetched: Boolean(fetched?.text),
    };
  }

  // Thread resolution by Message-ID chain.
  let conversationId: string | null = null;
  const parentIds = [
    ...new Set([
      ...(refs.inReplyTo ? [refs.inReplyTo] : []),
      ...[...refs.references].reverse(),
    ]),
  ];
  if (parentIds.length) {
    const { data: parent } = await db
      .from('channel_messages')
      .select('conversation_id')
      .eq('account_id', accountId)
      .eq('channel', 'email')
      .in('email_message_id', parentIds)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    conversationId = (parent?.conversation_id as string | undefined) ?? null;
  }

  const threadKey = threadKeyFor(sender.address, subject);
  if (!conversationId) {
    const { data: byKey } = await db
      .from('channel_conversations')
      .select('id')
      .eq('account_id', accountId)
      .eq('channel', 'email')
      .eq('external_user_id', threadKey)
      .maybeSingle();
    conversationId = (byKey?.id as string | undefined) ?? null;
  }

  const contactId = await upsertContactByEmail(
    db,
    accountId,
    settings.created_by,
    sender.name,
    sender.address
  );
  const bodyText = fetched?.text ?? null;
  const snippet = (bodyText ?? subject).slice(0, 200);

  if (!conversationId) {
    const { data: created, error } = await db
      .from('channel_conversations')
      .insert({
        account_id: accountId,
        channel: 'email',
        external_user_id: threadKey,
        customer_email: sender.address,
        subject,
        contact_id: contactId,
        display_name: sender.name ?? sender.address,
        status: 'open',
        last_message_text: snippet,
        last_message_at: now,
        last_customer_message_at: now,
        unread_count: 1,
      })
      .select('id')
      .single();
    if (error || !created)
      throw error ?? new Error('conversation_create_failed');
    conversationId = created.id as string;
  } else {
    const { data: conv } = await db
      .from('channel_conversations')
      .select('unread_count, contact_id')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle();
    await db
      .from('channel_conversations')
      .update({
        subject,
        customer_email: sender.address,
        display_name: sender.name ?? sender.address,
        ...(contactId && !conv?.contact_id ? { contact_id: contactId } : {}),
        status: 'open',
        last_message_text: snippet,
        last_message_at: now,
        last_customer_message_at: now,
        unread_count: ((conv?.unread_count as number) ?? 0) + 1,
      })
      .eq('id', conversationId)
      .eq('account_id', accountId);
  }

  // [CUSTOM EDIT] Attachments: download + store when possible.
  // Brevo needs BREVO_API_KEY env for its download endpoint;
  // without it (or on failure) metadata-only chips are stored
  // and the file remains in Gmail. Resend download_url is
  // fetched directly when present.
  const inboundMeta =
    fetched?.attachments?.length ? fetched.attachments : event.attachments;
  const storedAttachments: ChannelAttachment[] = [];
  for (const meta of inboundMeta ?? []) {
    let stored: ChannelAttachment = {
      name: meta.name,
      mime: meta.mime,
      size: meta.size,
      url: null,
      kind: kindFromMime(meta.mime),
    };
    try {
      let res: Response | null = null;
      if (meta.downloadUrl) {
        res = await fetch(meta.downloadUrl, {
          signal: AbortSignal.timeout(20_000),
        });
      } else if (
        meta.downloadToken &&
        event.emailId.startsWith('brevo:') &&
        process.env.BREVO_API_KEY?.trim()
      ) {
        res = await fetch(
          `https://api.brevo.com/v3/inbound/attachments/${encodeURIComponent(meta.downloadToken)}`,
          {
            headers: { 'api-key': process.env.BREVO_API_KEY.trim() },
            signal: AbortSignal.timeout(20_000),
          }
        );
      }
      if (res && !res.ok) {
        console.error('[email attachment] download failed', res.status, meta.name);
      }
      if (res?.ok) {
        stored = await storeAttachmentBytes(
          db,
          accountId,
          meta.name,
          meta.mime,
          Buffer.from(await res.arrayBuffer())
        );
      }
    } catch (err) {
      console.error('[email attachment] store failed', meta.name, err);
      // metadata-only fallback above
    }
    storedAttachments.push(stored);
  }

  // [CUSTOM EDIT] Bugfix 2026-12-29: inbound insert must use the
  // same migration-window fallback as compose/reply, else the
  // conversation preview updates but the message never saves
  // and the thread opens empty.
  const { error: insertError } = await insertEmailMessage(db, {
    account_id: accountId,
    conversation_id: conversationId,
    channel: 'email',
    direction: 'inbound',
    attachments: storedAttachments,
    sender_type: 'customer',
    content_text: bodyText,
    // Metadata-only rows are labelled so the UI can explain
    // why the body is missing instead of showing a blank.
    source: event.emailId.startsWith('brevo:')
      ? 'brevo_inbound'
      : bodyText
        ? 'resend_inbound'
        : 'resend_metadata_only',
    external_message_id: event.emailId,
    subject,
    email_message_id: messageId,
    in_reply_to: refs.inReplyTo,
    email_from: sender.address,
    email_to: event.to.map((t) => t.address).join(', ') || null,
    status: 'sent',
  });
  if (insertError) {
    // Unique-index race with a webhook retry = duplicate, fine.
    if (/duplicate|unique/i.test((insertError as { message?: string }).message ?? '')) {
      return {
        conversationId,
        duplicate: true,
        bodyFetched: Boolean(bodyText),
      };
    }
    throw insertError;
  }

  await db
    .from('email_settings')
    .update({
      last_event_at: now,
      last_event_type: 'email_received',
      last_error: bodyText ? null : 'body_not_fetched',
    })
    .eq('id', settings.id)
    .eq('account_id', accountId);

  return { conversationId, duplicate: false, bodyFetched: Boolean(bodyText) };
}

// ------------------------------------------------------------
// Reply sending
// ------------------------------------------------------------

export interface ReplyContext {
  conversationId: string;
  customerEmail: string;
  subject: string | null;
  /** Compose: use subject as-is, no "Re: " prefix. */
  subjectExact?: boolean;
  /** Last inbound Message-ID + chain for In-Reply-To/References. */
  inReplyTo: string | null;
  references: string[];
}

/**
 * Send a reply through the configured mailbox. SMTP wins when
 * fully configured, else Resend API. Throws BEFORE sending
 * anything when the mailbox is disabled/unconfigured — the
 * caller must not store a "sent" message in that case.
 */

// [CUSTOM EDIT] Bugfix 2026-12-29: compose mail was delivered
// but CRM reported failure when the post-send insert hit a
// not-yet-applied migration 098 (attachments column missing
// during deploy window). Retry once without attachments so a
// sent mail is never reported as failed / resent by the user.
export async function insertEmailMessage(
  db: SupabaseClient,
  row: Record<string, unknown>
): Promise<{ error: unknown }> {
  const first = await db.from('channel_messages').insert(row);
  if (!first.error) return { error: null };
  const msg = `${(first.error as { message?: string }).message ?? ''} ${(first.error as { code?: string }).code ?? ''}`;
  if (!/attachments|42703|PGRST204/.test(msg)) return { error: first.error };
  const rest = { ...row };
  const atts = coerceAttachments(rest.attachments);
  delete rest.attachments;
  if (atts.length) {
    console.error('[email] attachments column missing; embedding trailer fallback');
    rest.content_text = embedAttachmentsTrailer(
      typeof rest.content_text === 'string' ? rest.content_text : null, atts);
  }
  const retry = await db.from('channel_messages').insert(rest);
  return { error: retry.error ?? null };
}

export async function sendEmailReply(
  settings: EmailSettingsRow,
  ctx: ReplyContext,
  text: string,
  messageId: string,
  // [CUSTOM EDIT] Attachments: agent-uploaded files.
  attachments: ChannelAttachment[] = [],
  db?: SupabaseClient
): Promise<{ via: 'smtp' | 'resend'; providerId: string | null }> {
  const status = statusFor(settings);
  if (!settings.enabled || !status.replyReady || !settings.from_address) {
    throw new Error('mailbox_not_configured');
  }
  const to = parseEmailAddress(ctx.customerEmail);
  if (!to) throw new Error('invalid_recipient');
  const email: OutboundEmail = {
    fromName: settings.from_name,
    fromAddress: settings.from_address,
    toAddress: to.address,
    subject: ctx.subjectExact
      ? (ctx.subject?.trim() || '(no subject)')
      : replySubject(ctx.subject),
    text,
    messageId,
    inReplyTo: ctx.inReplyTo,
    references: ctx.references,
    date: new Date(),
    attachments: [],
  };
  for (const att of attachments) {
    const bytes = db ? await readAttachmentBytes(db, att) : null;
    if (!bytes) throw new Error('attachment_unavailable');
    email.attachments!.push({ name: att.name, mime: att.mime, content: bytes });
  }
  if (status.replyVia === 'smtp') {
    if (
      !settings.smtp_host ||
      !settings.smtp_user ||
      !settings.smtp_password_encrypted
    ) {
      throw new Error('mailbox_not_configured');
    }
    await sendViaSmtp(
      {
        host: settings.smtp_host,
        port: settings.smtp_port ?? (settings.smtp_secure ? 465 : 587),
        user: settings.smtp_user,
        password: decrypt(settings.smtp_password_encrypted),
        secure: settings.smtp_secure,
      },
      email
    );
    return { via: 'smtp', providerId: null };
  }
  const apiKey = resendApiKey(settings);
  if (!apiKey) throw new Error('mailbox_not_configured');
  const providerId = await sendViaResend(apiKey, email);
  return { via: 'resend', providerId };
}
