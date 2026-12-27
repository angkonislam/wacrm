// [CUSTOM — Angkon's fork]
// Server-side push fan-out. Every entry point is fail-safe: a
// missing migration (091), missing VAPID env, or a dead push
// endpoint must NEVER break the webhook/order/assign flow that
// triggered it. Callers fire-and-forget (void notify...()).

import { supabaseAdmin } from "@/lib/automations/admin-client";
import {
  buildPushPayload,
  prefAllows,
  type PushEventType,
  type PushPrefs,
} from "./logic";
import { sendPushNotification, vapidConfigFromEnv } from "./webpush";

interface NotifyInput {
  accountId: string;
  event: PushEventType;
  channel?: string;
  senderName?: string | null;
  preview?: string | null;
  orderNumber?: string | number | null;
  url?: string | null;
  tag?: string | null;
  /** Exclude the actor (e.g. the teammate who created the order). */
  excludeUserId?: string | null;
}

interface SubRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

async function fanOut(input: NotifyInput, onlyUserId: string | null): Promise<number> {
  const config = vapidConfigFromEnv();
  if (!config) return 0; // VAPID not set up yet — setup-needed state.
  const db = supabaseAdmin();

  let query = db
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth")
    .eq("account_id", input.accountId);
  if (onlyUserId) query = query.eq("user_id", onlyUserId);
  const { data: subs, error } = await query;
  if (error || !subs || subs.length === 0) return 0; // pre-091 or nobody subscribed

  const rows = (subs as SubRow[]).filter(
    (s) => !input.excludeUserId || s.user_id !== input.excludeUserId,
  );
  if (rows.length === 0) return 0;

  // Per-user toggles (Settings → Mobile app). Missing prefs row =
  // defaults (all on); missing table = also defaults, never crash.
  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const prefsByUser = new Map<string, Partial<PushPrefs>>();
  const { data: prefs } = await db
    .from("push_notification_prefs")
    .select("user_id, notify_messages, notify_orders, notify_assigned")
    .eq("account_id", input.accountId)
    .in("user_id", userIds);
  for (const p of prefs ?? []) {
    prefsByUser.set(p.user_id as string, p as Partial<PushPrefs>);
  }

  const payload = buildPushPayload(input);
  let sent = 0;
  await Promise.all(
    rows.map(async (row) => {
      if (!prefAllows(prefsByUser.get(row.user_id) ?? null, input.event)) return;
      const result = await sendPushNotification(
        config,
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        payload,
      );
      if (result.ok) sent += 1;
      if (result.gone) {
        // Push service says this device is gone — prune the row.
        await db.from("push_subscriptions").delete().eq("id", row.id);
      } else if (result.ok) {
        await db
          .from("push_subscriptions")
          .update({ last_used_at: new Date().toISOString() })
          .eq("id", row.id);
      }
    }),
  );
  return sent;
}

/** Notify every subscribed teammate in the account. Never throws. */
export async function notifyAccountPush(input: NotifyInput): Promise<number> {
  try {
    return await fanOut(input, null);
  } catch (err) {
    console.error("[pwa-push] notifyAccountPush failed:", err);
    return 0;
  }
}

/** Notify one user (assignment, test). Never throws. */
export async function notifyUserPush(
  input: NotifyInput & { userId: string },
): Promise<number> {
  try {
    return await fanOut(input, input.userId);
  } catch (err) {
    console.error("[pwa-push] notifyUserPush failed:", err);
    return 0;
  }
}
