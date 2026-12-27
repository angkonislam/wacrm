// [CUSTOM — Angkon's fork]
// Client-triggered push for events that happen in the browser
// (manual order create, conversation assignment). The client only
// names the event + row id; the server re-reads the row and
// verifies it belongs to the caller's account before sending, so
// this endpoint cannot be used to spam other accounts/users.
// Server-side events (WhatsApp/channel webhooks, Woo orders) call
// notifyAccountPush directly instead. Always 200 on a verified
// no-op (push unconfigured etc.) — callers fire-and-forget.

import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
// [CUSTOM EDIT] Rate limits (see src/lib/rate-limit.ts).
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { notifyAccountPush, notifyUserPush } from "@/features/pwa-push/server";

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    // [CUSTOM EDIT] 60/min per user; callers fire-and-forget, so a
    // 429 here is simply dropped client-side like other no-ops.
    const limit = checkRateLimit(`push-notify:${ctx.userId}`, RATE_LIMITS.pushNotify);
    if (!limit.success) return rateLimitResponse(limit);
    const body = await request.json().catch(() => null);
    const event = body?.event;
    const db = supabaseAdmin();

    if (event === "order" && typeof body.orderId === "string") {
      const { data: order } = await db
        .from("orders")
        .select("id, order_number, customer_name, total, currency, created_by")
        .eq("id", body.orderId)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (!order) return NextResponse.json({ ok: true, sent: 0 });
      const sent = await notifyAccountPush({
        accountId: ctx.accountId,
        event: "order",
        orderNumber: order.order_number as number,
        preview: order.customer_name
          ? `${order.customer_name} — ${order.currency} ${order.total}`
          : `${order.currency} ${order.total}`,
        url: `/orders?order=${order.id}`,
        tag: `wacrm-order-${order.id}`,
        excludeUserId: ctx.userId,
      });
      return NextResponse.json({ ok: true, sent });
    }

    if (event === "assigned" && typeof body.conversationId === "string") {
      const { data: conv } = await db
        .from("conversations")
        .select("id, assigned_agent_id, contact_id")
        .eq("id", body.conversationId)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      const assignee = conv?.assigned_agent_id as string | null;
      if (!conv || !assignee || assignee === ctx.userId) {
        return NextResponse.json({ ok: true, sent: 0 });
      }
      // Assignee must still be a member of this account.
      const { data: profile } = await db
        .from("profiles")
        .select("user_id")
        .eq("user_id", assignee)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (!profile) return NextResponse.json({ ok: true, sent: 0 });
      let contactName: string | null = null;
      if (conv.contact_id) {
        const { data: contact } = await db
          .from("contacts")
          .select("name, phone")
          .eq("id", conv.contact_id)
          .maybeSingle();
        contactName = (contact?.name as string) || (contact?.phone as string) || null;
      }
      const sent = await notifyUserPush({
        accountId: ctx.accountId,
        userId: assignee,
        event: "assigned",
        preview: contactName
          ? `Conversation with ${contactName}`
          : "A teammate assigned you a conversation",
        url: "/inbox",
        tag: `wacrm-assigned-${conv.id}`,
      });
      return NextResponse.json({ ok: true, sent });
    }

    return NextResponse.json({ error: "Unknown event" }, { status: 400 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
