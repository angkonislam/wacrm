// [CUSTOM — Angkon's fork] WooCommerce webhook receiver
// (roadmap #2; product.* topics added roadmap #7). WooCommerce
// POSTs order.created / order.updated / product.created /
// product.updated / product.deleted
// here, signed HMAC-SHA256 with the per-account secret generated
// in Settings -> WooCommerce. The accountId in the path only
// selects which secret to verify against — nothing is trusted
// until the signature checks out. No WhatsApp message is sent
// from here (WhatsApp is not connected yet; a confirmation hook
// can be added once templates exist — see feature README).

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { decrypt } from "@/lib/whatsapp/encryption";
import {
  isMissingWooTable,
  isWooOrderTopic,
  isWooPing,
  mapWooOrder,
} from "@/features/woocommerce-sync/logic";
import { verifyWooSignature } from "@/features/woocommerce-sync/signature";
import { syncWooOrder } from "@/features/woocommerce-sync/sync";
// [CUSTOM EDIT] Product Catalog (roadmap #7)
import {
  isWooProductTopic,
  mapWooProduct,
} from "@/features/product-catalog/logic";
import { syncWooProduct } from "@/features/product-catalog/sync";

export const maxDuration = 60;

const MAX_BODY_BYTES = 1_000_000;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

  const db = supabaseAdmin();
  const { data: integration, error } = await db
    .from("woocommerce_integrations")
    .select("enabled, webhook_secret_encrypted, store_url, created_by")
    .eq("account_id", accountId)
    .maybeSingle();

  if (error) {
    // Migration 076 not applied yet (preview / deploy window):
    // 503 makes WooCommerce retry later instead of dropping.
    if (isMissingWooTable(error)) {
      return NextResponse.json({ error: "pending_migration" }, { status: 503 });
    }
    console.error("[woocommerce webhook] integration lookup failed", error);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }
  if (!integration?.webhook_secret_encrypted) {
    return NextResponse.json({ error: "not_configured" }, { status: 404 });
  }
  if (!integration.enabled) {
    return NextResponse.json({ error: "disabled" }, { status: 403 });
  }

  let secret: string;
  try {
    secret = decrypt(integration.webhook_secret_encrypted as string);
  } catch (err) {
    console.error("[woocommerce webhook] secret decrypt failed", err);
    return NextResponse.json({ error: "internal" }, { status: 500 });
  }

  const signature = request.headers.get("x-wc-webhook-signature");
  if (!verifyWooSignature(rawBody, secret, signature)) {
    return NextResponse.json({ error: "bad_signature" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const topic = request.headers.get("x-wc-webhook-topic");
  const source = request.headers.get("x-wc-webhook-source");
  const now = new Date().toISOString();

  const touch = async (orderSynced: boolean) => {
    await db
      .from("woocommerce_integrations")
      .update({
        last_event_at: now,
        last_event_topic: topic ?? (isWooPing(payload) ? "ping" : null),
        ...(orderSynced ? { last_order_synced_at: now } : {}),
        ...(source && !integration.store_url
          ? { store_url: source.replace(/\/$/, "") }
          : {}),
      })
      .eq("account_id", accountId);
  };

  if (isWooPing(payload)) {
    await touch(false);
    return NextResponse.json({ ok: true, ping: true });
  }
  // [CUSTOM EDIT] Product Catalog (roadmap #7): product webhooks
  // upsert/archive catalog products on the same secret/signature.
  if (isWooProductTopic(topic)) {
    const { data: account } = await db
      .from("accounts")
      .select("default_currency")
      .eq("id", accountId)
      .maybeSingle();
    const mappedProduct = mapWooProduct(
      payload,
      topic,
      (account?.default_currency as string | undefined) ?? "USD",
    );
    if (!mappedProduct) {
      return NextResponse.json({ error: "bad_payload" }, { status: 400 });
    }
    try {
      const result = await syncWooProduct(
        db,
        accountId,
        mappedProduct,
        topic,
        (integration.created_by as string | null) ?? null,
      );
      if (result.pendingMigration) {
        // Migration 080 pending — 503 so Woo retries after merge.
        return NextResponse.json(
          { error: "pending_migration" },
          { status: 503 },
        );
      }
      await touch(false);
      return NextResponse.json({
        ok: true,
        productId: result.productId,
        created: result.created,
        skippedStale: result.skippedStale,
      });
    } catch (err) {
      console.error("[woocommerce webhook] product sync failed", err);
      return NextResponse.json({ error: "sync_failed" }, { status: 500 });
    }
  }

  if (!isWooOrderTopic(topic)) {
    // Signed but not an event we handle — ack so Woo stops.
    await touch(false);
    return NextResponse.json({ ok: true, ignored: topic });
  }

  const mapped = mapWooOrder(
    payload,
    source ?? (integration.store_url as string | null),
  );
  if (!mapped) {
    return NextResponse.json({ error: "bad_payload" }, { status: 400 });
  }

  try {
    const result = await syncWooOrder(
      db,
      accountId,
      mapped,
      (integration.created_by as string | null) ?? null,
    );
    await touch(true);
    return NextResponse.json({
      ok: true,
      orderId: result.orderId,
      created: result.created,
      skippedStale: result.skippedStale,
    });
  } catch (err) {
    console.error("[woocommerce webhook] sync failed", err);
    // 500 -> WooCommerce retries with backoff; upsert is idempotent.
    return NextResponse.json({ error: "sync_failed" }, { status: 500 });
  }
}
