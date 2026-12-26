// [CUSTOM — Angkon's fork] WooCommerce Sync settings API
// (roadmap #2). Owner/admin only. The webhook secret is stored
// encrypted (migration 076) and its plaintext is returned exactly
// once — in the generate-secret response — so the admin can paste
// it into WooCommerce. It is never readable again afterwards.

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { encrypt } from "@/lib/whatsapp/encryption";
import { generateWooSecret } from "@/features/woocommerce-sync/signature";
import { isMissingWooTable } from "@/features/woocommerce-sync/logic";

export const maxDuration = 30;

interface IntegrationRow {
  enabled: boolean;
  webhook_secret_encrypted: string | null;
  store_url: string | null;
  last_event_at: string | null;
  last_event_topic: string | null;
  last_order_synced_at: string | null;
}

function webhookUrl(request: Request, accountId: string): string {
  const base = (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || new URL(request.url).origin
  ).replace(/\/$/, "");
  return `${base}/api/woocommerce/webhook/${accountId}`;
}

function present(
  request: Request,
  accountId: string,
  row: IntegrationRow | null,
  pendingMigration = false,
) {
  return {
    pendingMigration,
    webhookUrl: webhookUrl(request, accountId),
    enabled: row?.enabled ?? true,
    hasSecret: Boolean(row?.webhook_secret_encrypted),
    storeUrl: row?.store_url ?? null,
    lastEventAt: row?.last_event_at ?? null,
    lastEventTopic: row?.last_event_topic ?? null,
    lastOrderSyncedAt: row?.last_order_synced_at ?? null,
  };
}

async function loadRow(accountId: string) {
  return supabaseAdmin()
    .from("woocommerce_integrations")
    .select(
      "enabled, webhook_secret_encrypted, store_url, last_event_at, last_event_topic, last_order_synced_at",
    )
    .eq("account_id", accountId)
    .maybeSingle();
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const { data, error } = await loadRow(ctx.accountId);
    if (error) {
      if (isMissingWooTable(error)) {
        return NextResponse.json(present(request, ctx.accountId, null, true));
      }
      throw error;
    }
    return NextResponse.json(
      present(request, ctx.accountId, data as IntegrationRow | null),
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      enabled?: boolean;
      storeUrl?: string;
    };
    const db = supabaseAdmin();

    const { data: existing, error: loadError } = await loadRow(ctx.accountId);
    if (loadError) {
      if (isMissingWooTable(loadError)) {
        return NextResponse.json(
          { error: "pending_migration" },
          { status: 503 },
        );
      }
      throw loadError;
    }

    const patch: Record<string, unknown> = {
      account_id: ctx.accountId,
      created_by: ctx.userId,
    };
    let generatedSecret: string | null = null;

    if (body.action === "generate-secret") {
      generatedSecret = generateWooSecret();
      patch.webhook_secret_encrypted = encrypt(generatedSecret);
      patch.enabled = true;
    } else if (body.action === "set-enabled") {
      patch.enabled = Boolean(body.enabled);
    } else if (body.action === "set-store-url") {
      const url = (body.storeUrl ?? "").trim();
      if (url && !/^https?:\/\/[^\s]+$/i.test(url)) {
        return NextResponse.json({ error: "invalid_url" }, { status: 400 });
      }
      patch.store_url = url ? url.replace(/\/$/, "") : null;
    } else {
      return NextResponse.json({ error: "unknown_action" }, { status: 400 });
    }

    const { error } = existing
      ? await db
          .from("woocommerce_integrations")
          .update(patch)
          .eq("account_id", ctx.accountId)
      : await db.from("woocommerce_integrations").insert(patch);
    if (error) throw error;

    const { data: row } = await loadRow(ctx.accountId);
    return NextResponse.json({
      ...present(request, ctx.accountId, row as IntegrationRow | null),
      // Plaintext exactly once, for pasting into WooCommerce.
      ...(generatedSecret ? { secret: generatedSecret } : {}),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
