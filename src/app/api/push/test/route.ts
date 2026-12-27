// [CUSTOM — Angkon's fork]
// Send a test push to the signed-in user's own devices only.
import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";
// [CUSTOM EDIT] Rate limits (see src/lib/rate-limit.ts).
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { notifyUserPush } from "@/features/pwa-push/server";
import { vapidConfigFromEnv } from "@/features/pwa-push/webpush";

export async function POST() {
  try {
    const ctx = await getCurrentAccount();
    // [CUSTOM EDIT] 5/min per user — own devices only, still spammable.
    const limit = checkRateLimit(`push-test:${ctx.userId}`, RATE_LIMITS.pushTest);
    if (!limit.success) return rateLimitResponse(limit);
    if (!vapidConfigFromEnv()) {
      return NextResponse.json(
        { error: "VAPID keys are not configured yet", setupNeeded: true },
        { status: 503 },
      );
    }
    const sent = await notifyUserPush({
      accountId: ctx.accountId,
      userId: ctx.userId,
      event: "test",
      url: "/connections?setup=mobile",
      tag: "wacrm-test",
    });
    return NextResponse.json({ ok: true, sent });
  } catch (err) {
    return toErrorResponse(err);
  }
}
