// [CUSTOM — Angkon's fork] Omni Inbox API: every channel's
// conversations in one latest-first list. Viewer+ read, account
// scoped, no migration. WhatsApp lives in `conversations`, the
// other five channels in `channel_conversations` (082/090).

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  sortOmni,
  type OmniChannel,
  type OmniConversation,
} from "@/features/omni-inbox/logic";

export const maxDuration = 30;

interface ContactJoin {
  name: string | null;
  phone: string | null;
  email: string | null;
}
const one = (c: ContactJoin | ContactJoin[] | null | undefined) =>
  Array.isArray(c) ? (c[0] ?? null) : (c ?? null);
const clean = (v: string | null | undefined) =>
  v && v.trim() ? v.trim() : null;

export async function GET(request: Request) {
  const archived = new URL(request.url).searchParams.get("archived") === "1";
  try {
    const ctx = await requireRole("viewer");
    const db = supabaseAdmin();

    const waQuery = (withArchived: boolean) => {
      let q = db
        .from("conversations")
        .select(
          "id, last_message_text, last_message_at, unread_count, contact:contacts(name, phone, email)",
        )
        .eq("account_id", ctx.accountId);
      if (withArchived) q = archived ? q.not("archived_at", "is", null) : q.is("archived_at", null);
      return q.order("last_message_at", { ascending: false, nullsFirst: false }).limit(200);
    };
    const chQuery = (withArchived: boolean) => {
      let q = db
        .from("channel_conversations")
        .select(
          "id, channel, external_user_id, display_name, customer_email, subject, page_url, last_message_text, last_message_at, unread_count, contact:contacts(name, phone, email)",
        )
        .eq("account_id", ctx.accountId);
      if (withArchived) q = archived ? q.not("archived_at", "is", null) : q.is("archived_at", null);
      return q.order("last_message_at", { ascending: false, nullsFirst: false }).limit(300);
    };
    let [wa, ch] = await Promise.all([waQuery(true), chQuery(true)]);
    // Pre-migration 101 fallback: archived_at column may not exist yet.
    if (wa.error && /archived_at/.test(wa.error.message ?? "")) wa = await waQuery(false);
    if (ch.error && /archived_at/.test(ch.error.message ?? "")) ch = await chQuery(false);
    if (wa.error) throw wa.error;
    // Channel tables missing pre-migration must not break WhatsApp rows.
    const channelRows = ch.error ? [] : (ch.data ?? []);

    const rows: OmniConversation[] = [
      ...(wa.data ?? []).map((r) => {
        const c = one(r.contact as ContactJoin | ContactJoin[] | null);
        return {
          id: r.id,
          channel: "whatsapp" as OmniChannel,
          displayName: clean(c?.name) ?? clean(c?.phone) ?? "WhatsApp",
          phone: clean(c?.phone),
          email: clean(c?.email),
          pageUrl: null,
          subject: null,
          lastMessageText: r.last_message_text,
          lastMessageAt: r.last_message_at,
          unreadCount: r.unread_count ?? 0,
        };
      }),
      ...channelRows.map((r) => {
        const c = one(r.contact as ContactJoin | ContactJoin[] | null);
        return {
          id: r.id,
          channel: r.channel as OmniChannel,
          displayName:
            clean(r.display_name) ??
            clean(c?.name) ??
            clean(r.customer_email) ??
            clean(c?.phone) ??
            r.external_user_id,
          phone: clean(c?.phone),
          email: clean(r.customer_email) ?? clean(c?.email),
          pageUrl: clean(r.page_url),
          subject: clean(r.subject),
          lastMessageText: r.last_message_text,
          lastMessageAt: r.last_message_at,
          unreadCount: r.unread_count ?? 0,
        };
      }),
    ];

    return NextResponse.json({ conversations: sortOmni(rows).slice(0, 300) });
  } catch (err) {
    return toErrorResponse(err);
  }
}
