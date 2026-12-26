// [CUSTOM — Angkon's fork] Phase 2 #4: TikTok webhook receiver.
// TikTok POSTs Business Messaging DM events here, signed with
// the TikTok-Signature header (HMAC-SHA256 with the developer
// app secret, TIKTOK_APP_SECRET env — fail-closed when unset,
// 5-minute replay window). The accountId in the path only
// selects the integration row — nothing is trusted until the
// signature checks out. NOTE: crm.miyardokan.com sits behind
// Cloudflare Access; this path needs an Access bypass like the
// other webhooks (see feature README) or TikTok can never
// reach it. Backend connect is deferred until TikTok grants
// Business Messaging API access (security review).

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { decrypt } from "@/lib/whatsapp/encryption";
import {
  isMissingChannelTable,
  parseTikTokEvents,
  verifyTikTokSignature,
} from "@/features/tiktok-channel/logic";
import {
  ingestTikTokEvent,
  type TikTokIntegration,
} from "@/features/tiktok-channel/sync";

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
    .eq("channel", "tiktok")
    .maybeSingle();
}

/** Some TikTok webhook setups probe with ?challenge= — echo it. */
export async function GET(request: Request) {
  const challenge = new URL(request.url).searchParams.get("challenge");
  if (challenge) {
    return NextResponse.json({ challenge });
  }
  return NextResponse.json({ ok: true });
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

  const signature = request.headers.get("tiktok-signature");
  if (
    !verifyTikTokSignature(rawBody, process.env.TIKTOK_APP_SECRET, signature)
  ) {
    return NextResponse.json({ error: "bad_signature" }, { status: 401 });
  }

  const db = supabaseAdmin();
  const { data: integration, error } = await loadIntegration(accountId);
  if (error) {
    if (isMissingChannelTable(error)) {
      // 503 -> TikTok retries (up to 72h) after migration lands.
      return NextResponse.json({ error: "pending_migration" }, { status: 503 });
    }
    console.error("[tiktok webhook] integration lookup failed", error);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
  if (!integration) {
    // Ack unknown accounts so TikTok stops retrying.
    return NextResponse.json({ ok: true, handled: ["not_configured"] });
  }
  if (!integration.enabled) {
    return NextResponse.json({ ok: true, handled: ["disabled"] });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  let accessToken: string | null = null;
  if (integration.access_token_encrypted) {
    try {
      accessToken = decrypt(integration.access_token_encrypted as string);
    } catch (err) {
      console.error("[tiktok webhook] token decrypt failed", err);
    }
  }

  const events = parseTikTokEvents(payload);
  const handled: string[] = [];
  try {
    for (const event of events) {
      const result = await ingestTikTokEvent(
        db,
        accountId,
        integration as TikTokIntegration,
        accessToken,
        event,
      );
      handled.push(result.handled);
    }
  } catch (err) {
    console.error("[tiktok webhook] ingest failed", err);
    // 500 -> TikTok retries; ingest dedupes on message ids.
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
