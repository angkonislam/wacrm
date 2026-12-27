// [CUSTOM — Angkon's fork] Connections hub status API.
// Viewer+ read-only aggregate for the /connections cards. Returns
// ONLY state + last activity + non-secret detail per connection —
// tokens/secrets are read solely as has* booleans and never leave
// the server. Missing tables (pre-migration) degrade to
// not-connected instead of erroring the whole page.

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  channelStatus,
  deriveState,
  emptyStatuses,
  type ConnectionId,
  type ConnectionStatus,
} from "@/features/connections/logic";
import { loadAiAgentSettings } from "@/features/ai-sales-agent/server";
import { providerKeyConfigured } from "@/features/ai-sales-agent/provider";
import { vapidConfigFromEnv } from "@/features/pwa-push/webpush";

export const maxDuration = 30;

type Db = ReturnType<typeof supabaseAdmin>;

async function safe<T>(fn: () => PromiseLike<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

async function whatsappStatus(db: Db, accountId: string) {
  const res = await safe(() =>
    db
      .from("whatsapp_config")
      .select("phone_number_id, access_token, status, connected_at, updated_at")
      .eq("account_id", accountId)
      .maybeSingle(),
  );
  const row = res?.data as {
    phone_number_id?: string | null;
    access_token?: string | null;
    status?: string | null;
    connected_at?: string | null;
  } | null;
  const configured = Boolean(row?.phone_number_id && row?.access_token);
  return {
    id: "whatsapp" as ConnectionId,
    state: deriveState(configured, row?.status !== "disconnected"),
    lastActivityAt: row?.connected_at ?? null,
    detail: null,
  } satisfies ConnectionStatus;
}

async function channelStatuses(db: Db, accountId: string) {
  const res = await safe(() =>
    db
      .from("channel_integrations")
      .select(
        "channel, enabled, external_id, display_name, access_token_encrypted, last_event_at",
      )
      .eq("account_id", accountId),
  );
  const rows = (res?.data ?? []) as Array<{
    channel: string;
    enabled: boolean;
    external_id: string | null;
    display_name: string | null;
    access_token_encrypted: string | null;
    last_event_at: string | null;
  }>;
  const byChannel = new Map(rows.map((r) => [r.channel, r]));
  return (["facebook", "instagram", "tiktok", "website"] as const).map(
    (id) => {
      const row = byChannel.get(id);
      return channelStatus(id, {
        enabled: row?.enabled,
        external_id: row?.external_id,
        display_name: row?.display_name,
        hasToken: Boolean(row?.access_token_encrypted),
        last_event_at: row?.last_event_at,
      });
    },
  );
}

async function emailStatus(db: Db, accountId: string) {
  const res = await safe(() =>
    db
      .from("email_settings")
      .select(
        "enabled, from_address, smtp_host, smtp_user, smtp_password_encrypted, resend_signing_secret_encrypted, resend_api_key_encrypted, last_event_at",
      )
      .eq("account_id", accountId)
      .maybeSingle(),
  );
  const row = res?.data as Record<string, unknown> | null;
  const configured = Boolean(
    row?.from_address &&
      (row?.resend_signing_secret_encrypted ||
        row?.resend_api_key_encrypted ||
        (row?.smtp_host && row?.smtp_password_encrypted)),
  );
  return {
    id: "email" as ConnectionId,
    state: deriveState(configured, Boolean(row?.enabled)),
    lastActivityAt: (row?.last_event_at as string | null) ?? null,
    detail: (row?.from_address as string | null) ?? null,
  } satisfies ConnectionStatus;
}

async function wooStatus(db: Db, accountId: string) {
  const res = await safe(() =>
    db
      .from("woocommerce_integrations")
      .select("enabled, webhook_secret_encrypted, store_url, last_event_at")
      .eq("account_id", accountId)
      .maybeSingle(),
  );
  const row = res?.data as {
    enabled?: boolean;
    webhook_secret_encrypted?: string | null;
    store_url?: string | null;
    last_event_at?: string | null;
  } | null;
  return {
    id: "woocommerce" as ConnectionId,
    state: deriveState(Boolean(row?.webhook_secret_encrypted), row?.enabled ?? true),
    lastActivityAt: row?.last_event_at ?? null,
    detail: row?.store_url ?? null,
  } satisfies ConnectionStatus;
}

async function aiStatus(db: Db, accountId: string) {
  const loaded = await safe(() => loadAiAgentSettings(db, accountId));
  const enabled = Boolean(loaded?.settings.enabled);
  return {
    id: "ai-agent" as ConnectionId,
    // Key present but agent off = disabled (ready, not running);
    // no key at all = not connected.
    state: deriveState(providerKeyConfigured(), enabled),
    lastActivityAt: null,
    detail: loaded?.settings.mode ?? null,
  } satisfies ConnectionStatus;
}

async function notificationsStatus(db: Db, accountId: string, userId: string) {
  const res = await safe(() =>
    db
      .from("push_subscriptions")
      .select("id, last_used_at, created_at")
      .eq("account_id", accountId)
      .eq("user_id", userId),
  );
  const subs = (res?.data ?? []) as Array<{
    last_used_at: string | null;
    created_at: string | null;
  }>;
  const last =
    subs
      .map((s) => s.last_used_at ?? s.created_at)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;
  return {
    id: "notifications" as ConnectionId,
    state: deriveState(vapidConfigFromEnv() !== null, subs.length > 0),
    lastActivityAt: last,
    detail: subs.length > 0 ? String(subs.length) : null,
  } satisfies ConnectionStatus;
}

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    const db = supabaseAdmin();
    const [whatsapp, channels, email, woo, ai, notifications] =
      await Promise.all([
        whatsappStatus(db, ctx.accountId),
        channelStatuses(db, ctx.accountId),
        emailStatus(db, ctx.accountId),
        wooStatus(db, ctx.accountId),
        aiStatus(db, ctx.accountId),
        notificationsStatus(db, ctx.accountId, ctx.userId),
      ]);
    const found = new Map<ConnectionId, ConnectionStatus>(
      [whatsapp, ...channels, email, woo, ai, notifications].map((s) => [
        s.id,
        s,
      ]),
    );
    return NextResponse.json({
      connections: emptyStatuses().map((s) => found.get(s.id) ?? s),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
