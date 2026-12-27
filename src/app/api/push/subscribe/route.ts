// [CUSTOM — Angkon's fork]
// Push subscription + prefs for the signed-in user.
// GET    -> setup status (VAPID configured? migration applied?),
//           this user's device count + toggles
// POST   -> save this device's subscription (upsert on endpoint)
// DELETE -> remove this device's subscription { endpoint }
// PUT    -> update toggles { notify_messages, ... }
// Pre-091 / missing VAPID env answers 200 with setup flags —
// the Settings panel shows "setup needed", never a crash.

import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
// [CUSTOM EDIT] Rate limits (see src/lib/rate-limit.ts).
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import {
  DEFAULT_PUSH_PREFS,
  validatePrefsPatch,
  validateSubscription,
} from "@/features/pwa-push/logic";
import { vapidConfigFromEnv } from "@/features/pwa-push/webpush";


// [CUSTOM EDIT] Shared per-user bucket for subscription mutations.
function subscribeLimit(userId: string) {
  const limit = checkRateLimit(`push-subscribe:${userId}`, RATE_LIMITS.pushSubscribe);
  return limit.success ? null : rateLimitResponse(limit);
}

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const db = supabaseAdmin();
    const { data: subs, error } = await db
      .from("push_subscriptions")
      .select("id, endpoint, user_agent, created_at, last_used_at")
      .eq("account_id", ctx.accountId)
      .eq("user_id", ctx.userId);
    const { data: prefs } = await db
      .from("push_notification_prefs")
      .select("notify_messages, notify_orders, notify_assigned")
      .eq("account_id", ctx.accountId)
      .eq("user_id", ctx.userId)
      .maybeSingle();
    return NextResponse.json({
      vapidConfigured: vapidConfigFromEnv() !== null,
      pendingMigration: Boolean(error),
      devices: (subs ?? []).map((s) => ({
        id: s.id,
        userAgent: s.user_agent,
        createdAt: s.created_at,
        lastUsedAt: s.last_used_at,
      })),
      prefs: { ...DEFAULT_PUSH_PREFS, ...(prefs ?? {}) },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const limited = subscribeLimit(ctx.userId);
    if (limited) return limited;
    const body = await request.json().catch(() => null);
    const sub = validateSubscription(body?.subscription ?? body);
    if (!sub) {
      return NextResponse.json({ error: "Invalid subscription" }, { status: 400 });
    }
    const db = supabaseAdmin();
    const { error } = await db.from("push_subscriptions").upsert(
      {
        account_id: ctx.accountId,
        user_id: ctx.userId,
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
        user_agent: request.headers.get("user-agent")?.slice(0, 300) ?? null,
      },
      { onConflict: "endpoint" },
    );
    if (error) {
      // Pre-091 preview: table missing.
      return NextResponse.json(
        { error: "Push is not set up yet (migration 091 pending)", pendingMigration: true },
        { status: 503 },
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const limited = subscribeLimit(ctx.userId);
    if (limited) return limited;
    const body = await request.json().catch(() => null);
    const endpoint = typeof body?.endpoint === "string" ? body.endpoint : null;
    if (!endpoint) {
      return NextResponse.json({ error: "endpoint required" }, { status: 400 });
    }
    const db = supabaseAdmin();
    await db
      .from("push_subscriptions")
      .delete()
      .eq("endpoint", endpoint)
      .eq("user_id", ctx.userId)
      .eq("account_id", ctx.accountId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const limited = subscribeLimit(ctx.userId);
    if (limited) return limited;
    const body = await request.json().catch(() => null);
    const patch = validatePrefsPatch(body);
    if (!patch) {
      return NextResponse.json({ error: "Invalid prefs" }, { status: 400 });
    }
    const db = supabaseAdmin();
    const { data: existing } = await db
      .from("push_notification_prefs")
      .select("notify_messages, notify_orders, notify_assigned")
      .eq("account_id", ctx.accountId)
      .eq("user_id", ctx.userId)
      .maybeSingle();
    const merged = { ...DEFAULT_PUSH_PREFS, ...(existing ?? {}), ...patch };
    const { error } = await db.from("push_notification_prefs").upsert(
      { account_id: ctx.accountId, user_id: ctx.userId, ...merged },
      { onConflict: "account_id,user_id" },
    );
    if (error) {
      return NextResponse.json(
        { error: "Push is not set up yet (migration 091 pending)", pendingMigration: true },
        { status: 503 },
      );
    }
    return NextResponse.json({ ok: true, prefs: merged });
  } catch (err) {
    return toErrorResponse(err);
  }
}
