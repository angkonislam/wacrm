// [CUSTOM — Angkon's fork] AI Sales Agent conversation state API
// (feature 6 of 8, 2026-12-27; registry row 28).
// GET: agent+ reads pause state + pending draft for the inbox.
// POST: agent+ one-tap pause/resume AI for that conversation.

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { AI_CHANNELS, type AiChannel } from "@/features/ai-sales-agent/logic";
import {
  loadAiAgentSettings,
  loadConversationState,
  setAiPaused,
} from "@/features/ai-sales-agent/server";

export const maxDuration = 30;

function parseChannel(raw: string | null): AiChannel | null {
  return AI_CHANNELS.includes(raw as AiChannel) ? (raw as AiChannel) : null;
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole("agent");
    const url = new URL(request.url);
    const channel = parseChannel(url.searchParams.get("channel"));
    const conversationId = url.searchParams.get("conversationId");
    if (!channel || !conversationId) {
      return NextResponse.json({ error: "missing_fields" }, { status: 400 });
    }
    const db = supabaseAdmin();
    const [{ settings }, state] = await Promise.all([
      loadAiAgentSettings(db, ctx.accountId),
      loadConversationState(db, ctx.accountId, channel, conversationId),
    ]);
    return NextResponse.json({
      // Inbox control hides itself entirely while the agent is OFF.
      enabled: settings.enabled,
      aiPaused: state.aiPaused,
      pauseReason: state.pauseReason,
      pendingDraft: state.pendingDraft,
      pendingDraftAt: state.pendingDraftAt,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("agent");
    const body = (await request.json().catch(() => ({}))) as {
      channel?: string;
      conversationId?: string;
      paused?: boolean;
    };
    const channel = parseChannel(body.channel ?? null);
    if (!channel || !body.conversationId || typeof body.paused !== "boolean") {
      return NextResponse.json({ error: "missing_fields" }, { status: 400 });
    }
    await setAiPaused(
      supabaseAdmin(),
      ctx.accountId,
      channel,
      body.conversationId,
      body.paused,
      body.paused ? "manual_pause" : "manual_resume",
    );
    return NextResponse.json({ ok: true, aiPaused: body.paused });
  } catch (err) {
    return toErrorResponse(err);
  }
}
