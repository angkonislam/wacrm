// [CUSTOM — Angkon's fork] Phase 2 #2: Instagram settings API.
// Owner/admin only. Connects an Instagram professional account
// (linked to a Facebook Page). The long-lived Page access token
// is stored encrypted (migration 082) and never returned —
// hasToken is all the UI ever learns. external_id = IG account
// id, display_name = @username, linked_external_id = Page ID
// (migration 083; graceful while it is pending).

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { encrypt } from "@/lib/whatsapp/encryption";
import {
  generateVerifyToken,
  isMissingChannelTable,
} from "@/features/instagram-channel/logic";

export const maxDuration = 30;

interface Row {
  enabled: boolean;
  external_id: string | null;
  display_name: string | null;
  access_token_encrypted: string | null;
  verify_token: string | null;
  last_event_at: string | null;
  last_event_type: string | null;
  linked_external_id?: string | null;
}

function webhookUrl(request: Request, accountId: string): string {
  const base = (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || new URL(request.url).origin
  ).replace(/\/$/, "");
  return `${base}/api/instagram/webhook/${accountId}`;
}

function present(
  request: Request,
  accountId: string,
  row: Row | null,
  pendingMigration = false,
) {
  return {
    pendingMigration,
    webhookUrl: webhookUrl(request, accountId),
    connected: Boolean(row?.access_token_encrypted && row?.external_id),
    enabled: row?.enabled ?? true,
    igAccountId: row?.external_id ?? null,
    username: row?.display_name ?? null,
    linkedPageId: row?.linked_external_id ?? null,
    hasToken: Boolean(row?.access_token_encrypted),
    verifyToken: row?.verify_token ?? null,
    lastEventAt: row?.last_event_at ?? null,
    lastEventType: row?.last_event_type ?? null,
    appSecretConfigured: Boolean(process.env.META_APP_SECRET),
  };
}

async function loadRow(accountId: string) {
  const withLinked = await supabaseAdmin()
    .from("channel_integrations")
    .select(
      "enabled, external_id, display_name, access_token_encrypted, verify_token, last_event_at, last_event_type, linked_external_id",
    )
    .eq("account_id", accountId)
    .eq("channel", "instagram")
    .maybeSingle();
  // Migration 083 pending: linked_external_id does not exist yet.
  if (withLinked.error && /linked_external_id/.test(withLinked.error.message)) {
    return supabaseAdmin()
      .from("channel_integrations")
      .select(
        "enabled, external_id, display_name, access_token_encrypted, verify_token, last_event_at, last_event_type",
      )
      .eq("account_id", accountId)
      .eq("channel", "instagram")
      .maybeSingle();
  }
  return withLinked;
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const { data, error } = await loadRow(ctx.accountId);
    if (error) {
      if (isMissingChannelTable(error)) {
        return NextResponse.json(present(request, ctx.accountId, null, true));
      }
      throw error;
    }
    return NextResponse.json(
      present(request, ctx.accountId, data as Row | null),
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
      igAccountId?: string;
      username?: string;
      linkedPageId?: string;
      accessToken?: string;
    };
    const db = supabaseAdmin();
    const { data: existing, error: loadError } = await loadRow(ctx.accountId);
    if (loadError) {
      if (isMissingChannelTable(loadError)) {
        return NextResponse.json(
          { error: "pending_migration" },
          { status: 503 },
        );
      }
      throw loadError;
    }

    const patch: Record<string, unknown> = {
      account_id: ctx.accountId,
      channel: "instagram",
      created_by: ctx.userId,
    };
    if (!existing?.verify_token) patch.verify_token = generateVerifyToken();

    if (body.action === "connect") {
      const igAccountId = (body.igAccountId ?? "").trim();
      const token = (body.accessToken ?? "").trim();
      if (!igAccountId || !token) {
        return NextResponse.json({ error: "missing_fields" }, { status: 400 });
      }
      patch.external_id = igAccountId;
      patch.display_name =
        (body.username ?? "").trim().replace(/^@/, "") || null;
      patch.linked_external_id = (body.linkedPageId ?? "").trim() || null;
      patch.access_token_encrypted = encrypt(token);
      patch.enabled = true;
    } else if (body.action === "set-enabled") {
      patch.enabled = Boolean(body.enabled);
    } else if (body.action === "regenerate-verify-token") {
      patch.verify_token = generateVerifyToken();
    } else if (body.action === "disconnect") {
      patch.access_token_encrypted = null;
      patch.external_id = null;
      patch.display_name = null;
      patch.linked_external_id = null;
      patch.enabled = false;
    } else {
      return NextResponse.json({ error: "unknown_action" }, { status: 400 });
    }

    const write = (row: Record<string, unknown>) =>
      existing
        ? db
            .from("channel_integrations")
            .update(row)
            .eq("account_id", ctx.accountId)
            .eq("channel", "instagram")
        : db.from("channel_integrations").insert(row);
    let { error } = await write(patch);
    if (error && /linked_external_id/.test(error.message)) {
      // Migration 083 pending — save without the linked Page ID.
      const { linked_external_id: _dropped, ...rest } = patch;
      void _dropped;
      ({ error } = await write(rest));
    }
    if (error) throw error;

    const { data: row } = await loadRow(ctx.accountId);
    return NextResponse.json(present(request, ctx.accountId, row as Row | null));
  } catch (err) {
    return toErrorResponse(err);
  }
}
