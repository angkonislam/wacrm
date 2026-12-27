// [CUSTOM — Angkon's fork] Chatwoot-gap #5: Resend inbound
// email webhook. Resend POSTs `email.received` (metadata only)
// signed with Svix headers against the per-account signing
// secret saved in Settings → Email. Fail-closed: no saved
// secret, disabled mailbox, stale timestamp or bad signature
// stores nothing. The accountId in the path only selects the
// settings row — nothing is trusted until the signature
// checks out. NOTE: crm.miyardokan.com sits behind Cloudflare
// Access; this path needs an Access bypass like the other
// webhooks (see feature README) or Resend can never reach it.

import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { decrypt } from '@/lib/whatsapp/encryption';
import {
  isMissingEmailTable,
  parseResendInboundEvent,
  verifyResendSignature,
} from '@/features/email-inbox/logic';
import {
  fetchResendEmail,
  ingestInboundEmail,
  loadEmailSettings,
  resendApiKey,
} from '@/features/email-inbox/sync';

export const maxDuration = 60;

const MAX_BODY_BYTES = 1_000_000;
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
  if (!settings || !settings.resend_signing_secret_encrypted) {
    return NextResponse.json({ error: 'not_configured' }, { status: 404 });
  }
  if (!settings.enabled) {
    return NextResponse.json({ error: 'disabled' }, { status: 403 });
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

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'bad_json' }, { status: 400 });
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
