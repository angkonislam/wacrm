// [CUSTOM — Angkon's fork] AI Sales Agent draft API
// (feature 6 of 8, 2026-12-27; registry row 28).
// Agent+ asks for a catalog-grounded draft for one conversation;
// the draft is returned for insertion into the composer — a
// human edits and sends. Nothing is sent from here, ever.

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
    const ctx = await requireRole("agent");
    // [CUSTOM EDIT] Per-user + per-account caps on the shared
    // provider key (same budgets as upstream AI draft).
    const userLimit = checkRateLimit(`ai-sales-draft:${ctx.userId}`, RATE_LIMITS.aiDraft);
    if (!userLimit.success) return rateLimitResponse(userLimit);
    const accountLimit = checkRateLimit(
      `ai-sales-draft-account:${ctx.accountId}`,
      RATE_LIMITS.aiDraftAccount,
    );
    if (!accountLimit.success) return rateLimitResponse(accountLimit);
    const body = (await request.json().catch(() => ({}))) as {
      channel?: string;
      conversationId?: string;
    };
    if (
      !body.conversationId ||
      !AI_CHANNELS.includes(body.channel as AiChannel)
    ) {
      return NextResponse.json({ error: "missing_fields" }, { status: 400 });
    }
    // Verify the conversation belongs to this account before
    // spending tokens on its history.
    const db = supabaseAdmin();
    const table =
      body.channel === "whatsapp" ? "conversations" : "channel_conversations";
    const { data: conversation } = await db
      .from(table)
      .select("id")
      .eq("id", body.conversationId)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (!conversation) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    const result = await generateSalesDraft({
      db,
      accountId: ctx.accountId,
      channel: body.channel as AiChannel,
      conversationId: body.conversationId,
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
