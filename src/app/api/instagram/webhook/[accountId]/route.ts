// [CUSTOM — Angkon's fork] Phase 2 #2: Instagram webhook receiver.
// Meta POSTs Instagram DM/comment/story events here, signed
// X-Hub-Signature-256 with the Meta app secret (META_APP_SECRET
// env — fail-closed when unset). GET answers Meta's verify
// challenge against the per-account verify token from Settings.
// The accountId in the path only selects the integration row —
// nothing is trusted until the signature checks out. NOTE:
// crm.miyardokan.com sits behind Cloudflare Access; this path
// needs an Access bypass like the WhatsApp/WooCommerce webhooks
// (see feature README) or Meta can never reach it.

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { decrypt } from "@/lib/whatsapp/encryption";
import {
  isMissingChannelTable,
  parseInstagramEvents,
  verifyMetaSignature,
} from "@/features/instagram-channel/logic";
import {
  ingestInstagramEvent,
  type InstagramIntegration,
} from "@/features/instagram-channel/sync";

export const maxDuration = 60;

const MAX_BODY_BYTES = 1_000_000;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadIntegration(accountId: string) {
  return supabaseAdmin()
    .from("channel_integrations")
    .select(
      "id, enabled, external_id, display_name, access_token_encrypted, verify_token, created_by",
    )
    .eq("account_id", accountId)
    .eq("channel", "instagram")
    .maybeSingle();
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ accountId: string }> },
) {
  const { accountId } = await params;
  if (!UUID_RE.test(accountId)) {
    return new NextResponse("not_found", { status: 404 });
  }
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const { data, error } = await loadIntegration(accountId);
  if (error) {
    if (isMissingChannelTable(error)) {
      return new NextResponse("pending_migration", { status: 503 });
    }
    return new NextResponse("internal", { status: 500 });
  }
  if (
    mode === "subscribe" &&
    challenge &&
    data?.verify_token &&
    token === data.verify_token
  ) {
    return new NextResponse(challenge, { status: 200 });
  }
  return new NextResponse("forbidden", { status: 403 });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ accountId: string }> },
) {
  const { accountId } = await params;
  if (!UUID_RE.test(accountId)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "too_large" }, { status: 413 });
  }

  const signature = request.headers.get("x-hub-signature-256");
  if (
    !verifyMetaSignature(rawBody, process.env.META_APP_SECRET, signature)
  ) {
    return NextResponse.json({ error: "bad_signature" }, { status: 401 });
  }

  const db = supabaseAdmin();
  const { data: integration, error } = await loadIntegration(accountId);
  if (error) {
    if (isMissingChannelTable(error)) {
      // 503 -> Meta retries after migration 082/083 lands.
      return NextResponse.json({ error: "pending_migration" }, { status: 503 });
    }
    console.error("[instagram webhook] integration lookup failed", error);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
  if (!integration) {
    return NextResponse.json({ error: "not_configured" }, { status: 404 });
  }
  if (!integration.enabled) {
    return NextResponse.json({ error: "disabled" }, { status: 403 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  let pageToken: string | null = null;
  if (integration.access_token_encrypted) {
    try {
      pageToken = decrypt(integration.access_token_encrypted as string);
    } catch (err) {
      console.error("[instagram webhook] token decrypt failed", err);
    }
  }

  const events = parseInstagramEvents(payload);
  const handled: string[] = [];
  try {
    for (const event of events) {
      const result = await ingestInstagramEvent(
        db,
        accountId,
        integration as InstagramIntegration,
        pageToken,
        event,
      );
      handled.push(result.handled);
    }
  } catch (err) {
    console.error("[instagram webhook] ingest failed", err);
    // 500 -> Meta retries; ingest dedupes on external ids.
    return NextResponse.json({ error: "ingest_failed" }, { status: 500 });
  }

  await db
    .from("channel_integrations")
    .update({
      last_event_at: new Date().toISOString(),
      last_event_type: handled[0] ?? "ignored",
    })
    .eq("id", integration.id)
    .eq("account_id", accountId);

  return NextResponse.json({ ok: true, handled });
}
