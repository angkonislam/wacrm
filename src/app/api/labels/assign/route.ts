// [CUSTOM — Angkon's fork]
// POST /api/labels/assign { channel, conversationId, assigneeId }
// Assign/unassign a conversation to a team member (agent+).
// assigneeId null = unassign. WhatsApp writes upstream
// conversations.assigned_agent_id (notification trigger fires);
// channel threads write channel_conversations.assigned_agent_id
// (migration 087 — pre-merge returns pendingMigration).

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import {
  isLabelChannel,
  isMissingLabelsTable,
} from "@/features/labels-team-assign/logic";
import {
  conversationInAccount,
  labelsDb,
} from "@/features/labels-team-assign/server";

export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("agent");
    const body = await request.json().catch(() => ({}));
    const { channel, conversationId, assigneeId } = body as {
      channel?: unknown;
      conversationId?: unknown;
      assigneeId?: unknown;
    };
    if (
      typeof conversationId !== "string" ||
      !isLabelChannel(channel) ||
      !(assigneeId === null || typeof assigneeId === "string")
    ) {
      return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    }
    const db = labelsDb();
    if (assigneeId !== null) {
      const { data: member } = await db
        .from("profiles")
        .select("user_id")
        .eq("user_id", assigneeId)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (!member) {
        return NextResponse.json(
          { error: "assignee_not_member" },
          { status: 400 },
        );
      }
    }
    if (!(await conversationInAccount(ctx.accountId, channel, conversationId))) {
      return NextResponse.json(
        { error: "conversation_not_found" },
        { status: 404 },
      );
    }

    const { error } =
      channel === "whatsapp"
        ? await db
            .from("conversations")
            .update({ assigned_agent_id: assigneeId })
            .eq("id", conversationId)
            .eq("account_id", ctx.accountId)
        : await db
            .from("channel_conversations")
            .update({ assigned_agent_id: assigneeId })
            .eq("id", conversationId)
            .eq("account_id", ctx.accountId)
            .eq("channel", channel);
    if (error) {
      if (isMissingLabelsTable(error)) {
        return NextResponse.json({ pendingMigration: true }, { status: 409 });
      }
      throw error;
    }
    return NextResponse.json({ ok: true, assigneeId });
  } catch (err) {
    return toErrorResponse(err);
  }
}
