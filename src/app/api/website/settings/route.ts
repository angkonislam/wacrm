// [CUSTOM — Angkon's fork] Phase 2 #3: Website settings API.
// Owner/admin only. external_id = PUBLIC site key (embed
// snippet), config JSONB = title/greeting/color/allowed
// domains/require-contact (migration 085). No secret stored.

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  generateSiteKey,
  isMissingChannelTable,
  normalizeDomains,
  parseWidgetConfig,
} from "@/features/website-chat/logic";

export const maxDuration = 30;

interface Row {
  enabled: boolean;
  external_id: string | null;
  config: unknown;
  last_event_at: string | null;
  last_event_type: string | null;
}

function present(request: Request, row: Row | null, pendingMigration = false) {
  const base = (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || new URL(request.url).origin
  ).replace(/\/$/, "");
  const siteKey = row?.external_id ?? null;
  return {
    pendingMigration,
    enabled: row?.enabled ?? true,
    siteKey,
    config: parseWidgetConfig(row?.config),
    snippet: siteKey
      ? `<script src="${base}/chat-widget.js" data-site-key="${siteKey}" async></script>`
      : null,
    lastEventAt: row?.last_event_at ?? null,
    lastEventType: row?.last_event_type ?? null,
  };
}

async function loadRow(accountId: string) {
  return supabaseAdmin()
    .from("channel_integrations")
    .select("enabled, external_id, config, last_event_at, last_event_type")
    .eq("account_id", accountId)
    .eq("channel", "website")
    .maybeSingle();
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const { data, error } = await loadRow(ctx.accountId);
    if (error) {
      if (isMissingChannelTable(error) || /config/.test(error.message)) {
        return NextResponse.json(present(request, null, true));
      }
      throw error;
    }
    return NextResponse.json(present(request, data as Row | null));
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
      config?: Record<string, unknown>;
    };
    const db = supabaseAdmin();
    const { data: existing, error: loadError } = await loadRow(ctx.accountId);
    if (loadError) {
      if (isMissingChannelTable(loadError) || /config/.test(loadError.message)) {
        return NextResponse.json({ error: "pending_migration" }, { status: 503 });
      }
      throw loadError;
    }

    const patch: Record<string, unknown> = {
      account_id: ctx.accountId,
      channel: "website",
      created_by: ctx.userId,
    };
    if (!existing?.external_id) patch.external_id = generateSiteKey();

    if (body.action === "save-config") {
      const cfg = parseWidgetConfig(body.config ?? {});
      cfg.allowedDomains = normalizeDomains(
        (body.config as { allowedDomains?: unknown })?.allowedDomains,
      );
      patch.config = cfg;
      patch.enabled = true;
    } else if (body.action === "set-enabled") {
      patch.enabled = Boolean(body.enabled);
    } else if (body.action === "regenerate-key") {
      // Old snippet stops working immediately.
      patch.external_id = generateSiteKey();
    } else {
      return NextResponse.json({ error: "unknown_action" }, { status: 400 });
    }

    const { error } = existing
      ? await db
          .from("channel_integrations")
          .update(patch)
          .eq("account_id", ctx.accountId)
          .eq("channel", "website")
      : await db.from("channel_integrations").insert(patch);
    if (error) throw error;

    const { data: row } = await loadRow(ctx.accountId);
    return NextResponse.json(present(request, row as Row | null));
  } catch (err) {
    return toErrorResponse(err);
  }
}
