// [CUSTOM — Angkon's fork]
// POST /api/labels/attach { labelId, channel, conversationId, attached }
// Attach/detach one label on one conversation (agent+). The
// conversation and label must both belong to the caller's account.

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
    const { labelId, channel, conversationId, attached } = body as {
      labelId?: unknown;
      channel?: unknown;
      conversationId?: unknown;
      attached?: unknown;
    };
    if (
      typeof labelId !== "string" ||
      typeof conversationId !== "string" ||
      !isLabelChannel(channel) ||
      typeof attached !== "boolean"
    ) {
      return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    }
    const db = labelsDb();
    const { data: label } = await db
      .from("labels")
      .select("id")
      .eq("id", labelId)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    if (!label) {
      return NextResponse.json({ error: "label_not_found" }, { status: 404 });
    }
    if (!(await conversationInAccount(ctx.accountId, channel, conversationId))) {
      return NextResponse.json(
        { error: "conversation_not_found" },
        { status: 404 },
      );
    }

    const { error } = attached
      ? await db.from("conversation_labels").upsert(
          {
            account_id: ctx.accountId,
            label_id: labelId,
            channel,
            conversation_id: conversationId,
            created_by: ctx.userId,
          },
          { onConflict: "label_id,channel,conversation_id" },
        )
      : await db
          .from("conversation_labels")
          .delete()
          .eq("account_id", ctx.accountId)
          .eq("label_id", labelId)
          .eq("channel", channel)
          .eq("conversation_id", conversationId);
    if (error) {
      if (isMissingLabelsTable(error)) {
        return NextResponse.json({ pendingMigration: true }, { status: 409 });
      }
      throw error;
    }
    return NextResponse.json({ ok: true, attached });
  } catch (err) {
    return toErrorResponse(err);
  }
}
