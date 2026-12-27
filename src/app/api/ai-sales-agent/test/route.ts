// [CUSTOM — Angkon's fork] AI Sales Agent test box API
// (feature 6 of 8, 2026-12-27; registry row 28).
// Owner/admin simulates a customer message and sees the draft +
// grounding. Sends nothing, creates no order, works while the
// agent is still OFF (explicit admin test) but still needs the
// env provider key. The call is usage-logged like any other.

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
// [CUSTOM EDIT] Rate-limit LLM spend like upstream /api/ai/draft.
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { AI_CHANNELS, type AiChannel } from "@/features/ai-sales-agent/logic";
import { generateSalesDraft } from "@/features/ai-sales-agent/server";

export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("admin");
    // [CUSTOM EDIT] Per-user + per-account caps on the shared
    // provider key (same budgets as upstream AI draft).
    const userLimit = checkRateLimit(`ai-sales-test:${ctx.userId}`, RATE_LIMITS.aiDraft);
    if (!userLimit.success) return rateLimitResponse(userLimit);
    const accountLimit = checkRateLimit(
      `ai-sales-test-account:${ctx.accountId}`,
      RATE_LIMITS.aiDraftAccount,
    );
    if (!accountLimit.success) return rateLimitResponse(accountLimit);
    const body = (await request.json().catch(() => ({}))) as {
      channel?: string;
      text?: string;
    };
    const text = (body.text ?? "").trim();
    if (!text) {
      return NextResponse.json({ error: "missing_fields" }, { status: 400 });
    }
    const channel = AI_CHANNELS.includes(body.channel as AiChannel)
      ? (body.channel as AiChannel)
      : "whatsapp";
    const result = await generateSalesDraft({
      db: supabaseAdmin(),
      accountId: ctx.accountId,
      channel,
      conversationId: null,
      simulateText: text,
    });
    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.error === "pending_migration" ? 503 : 409 },
      );
    }
    return NextResponse.json(result);
  } catch (err) {
    return toErrorResponse(err);
  }
}
