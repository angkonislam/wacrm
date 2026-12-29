// [CUSTOM — Angkon's fork] Chatwoot-gap #5: inbound email
// webhook, two providers on one endpoint:
//  - Resend POSTs `email.received` (metadata only) signed with
//    Svix headers against the per-account signing secret saved
//    in Connections → Email.
//  - Brevo inbound parsing POSTs `inboundEmailProcessed` with
//    items[] (full body inline), authenticated by the shared
//    secret in BREVO_INBOUND_SECRET env, sent as
//    `Authorization: Bearer <secret>` (preferred),
//    `x-brevo-secret: <secret>`, or `?secret=<secret>` when the
//    Brevo webhook form only allows a URL. Use
//    `?provider=brevo` on the webhook URL.
// Fail-closed either way: unconfigured/disabled/bad auth stores
// nothing. The accountId in the path only selects the settings
// row. NOTE: crm.miyardokan.com sits behind Cloudflare Access;
// this path needs an Access bypass like the other webhooks.

import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { decrypt } from '@/lib/whatsapp/encryption';
import {
  isMissingEmailTable,
  parseBrevoInboundEvent,
  parseResendInboundEvent,
  verifyBrevoSecret,
  verifyResendSignature,
} from '@/features/email-inbox/logic';
import {
  fetchResendEmail,
  ingestInboundEmail,
  loadEmailSettings,
  resendApiKey,
} from '@/features/email-inbox/sync';

export const maxDuration = 60;

const MAX_BODY_BYTES = 5_000_000;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ accountId: string }> }
) {
  const { accountId } = await params;
  if (!UUID_RE.test(accountId)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'too_large' }, { status: 413 });
  }

  const db = supabaseAdmin();
  const { row: settings, error } = await loadEmailSettings(db, accountId);
  if (error) {
    if (isMissingEmailTable(error)) {
      // 503 -> Resend retries after migration 090 lands.
      return NextResponse.json({ error: 'pending_migration' }, { status: 503 });
    }
    console.error('[email webhook] settings lookup failed', error);
    return NextResponse.json({ error: 'internal' }, { status: 500 });
  }
  if (!settings) {
    return NextResponse.json({ error: 'not_configured' }, { status: 404 });
  }
  if (!settings.enabled) {
    return NextResponse.json({ error: 'disabled' }, { status: 403 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'bad_json' }, { status: 400 });
  }

  const url = new URL(request.url);
  const isBrevo =
    url.searchParams.get('provider') === 'brevo' ||
    (payload !== null &&
      typeof payload === 'object' &&
      Array.isArray((payload as Record<string, unknown>).items));

  if (isBrevo) {
    const bearer = request.headers
      .get('authorization')
      ?.replace(/^Bearer\s+/i, '');
    const provided =
      bearer ||
      request.headers.get('x-brevo-secret') ||
      url.searchParams.get('secret');
    if (!verifyBrevoSecret(provided, process.env.BREVO_INBOUND_SECRET)) {
      return NextResponse.json({ error: 'bad_secret' }, { status: 401 });
    }
    const items = parseBrevoInboundEvent(payload);
    if (!items.length) {
      return NextResponse.json({ ok: true, ignored: true });
    }
    try {
      const results = [];
      for (const item of items) {
        if (!item.from) continue;
        results.push(
          await ingestInboundEmail(db, settings, item, {
            text: item.text,
            headers: item.headers,
            subject: item.subject,
          })
        );
      }
      if (!results.length) {
        return NextResponse.json({ error: 'missing_sender' }, { status: 400 });
      }
      return NextResponse.json({ ok: true, provider: 'brevo', results });
    } catch (err) {
      console.error('[email webhook] brevo ingest failed', err);
      return NextResponse.json({ error: 'internal' }, { status: 500 });
    }
  }

  if (!settings.resend_signing_secret_encrypted) {
    return NextResponse.json({ error: 'not_configured' }, { status: 404 });
  }
  let signingSecret: string;
  try {
    signingSecret = decrypt(settings.resend_signing_secret_encrypted);
  } catch {
    return NextResponse.json({ error: 'secret_unreadable' }, { status: 500 });
  }
  const verified = verifyResendSignature(
    rawBody,
    {
      id: request.headers.get('svix-id'),
      timestamp: request.headers.get('svix-timestamp'),
      signature: request.headers.get('svix-signature'),
    },
    signingSecret
  );
  if (!verified) {
    return NextResponse.json({ error: 'bad_signature' }, { status: 401 });
  }

  const event = parseResendInboundEvent(payload);
  if (!event) {
    // Other Resend event types (sent/delivered/…) are acked so
    // Resend stops retrying; only email.received is ingested.
    return NextResponse.json({ ok: true, ignored: true });
  }
  if (!event.from) {
    return NextResponse.json({ error: 'missing_sender' }, { status: 400 });
  }

  // Body/headers live behind the Receiving API (Full-access
  // key). Without a key we still store subject/sender/thread,
  // marked metadata-only, instead of dropping the email.
  const apiKey = resendApiKey(settings);
  const fetched = apiKey ? await fetchResendEmail(apiKey, event.emailId) : null;

  try {
    const result = await ingestInboundEmail(db, settings, event, fetched);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[email webhook] ingest failed', err);
    return NextResponse.json({ error: 'internal' }, { status: 500 });
  }
}
