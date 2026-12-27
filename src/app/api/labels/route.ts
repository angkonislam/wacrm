// [CUSTOM — Angkon's fork]
// Labels API (Chatwoot-gap #2).
//   GET    ?channel=whatsapp|facebook|instagram|tiktok|website
//          -> labels + that channel's links + team members +
//             assignment map + caller info. Viewer+ read.
//             Pre-087 (preview before merge): pendingMigration true
//             with empty lists, UI degrades instead of crashing.
//   POST   { name, color }        create label (agent+)
//   PATCH  { id, name, color }    edit label (agent+)
//   DELETE ?id=                   delete label + its links (agent+)

import { NextResponse } from "next/server";
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import {
  isLabelChannel,
  isMissingLabelsTable,
  validateLabelInput,
  type LabelChannel,
} from "@/features/labels-team-assign/logic";
import { labelsDb, listMembers } from "@/features/labels-team-assign/server";

export const maxDuration = 30;

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const channelParam = new URL(request.url).searchParams.get("channel");
    const channel: LabelChannel = isLabelChannel(channelParam)
      ? channelParam
      : "whatsapp";
    const db = labelsDb();
    const members = await listMembers(ctx.accountId);
    const base = {
      labels: [] as unknown[],
      links: [] as unknown[],
      members,
      assignments: {} as Record<string, string | null>,
      currentUserId: ctx.userId,
      canEdit: hasMinRole(ctx.role, "agent"),
    };

    const { data: labels, error: labelsError } = await db
      .from("labels")
      .select("id, name, color")
      .eq("account_id", ctx.accountId)
      .order("name", { ascending: true });
    if (labelsError) {
      if (isMissingLabelsTable(labelsError)) {
        return NextResponse.json({ pendingMigration: true, ...base });
      }
      throw labelsError;
    }

    const { data: links, error: linksError } = await db
      .from("conversation_labels")
      .select("label_id, channel, conversation_id")
      .eq("account_id", ctx.accountId)
      .eq("channel", channel)
      .limit(5000);
    if (linksError) {
      if (isMissingLabelsTable(linksError)) {
        return NextResponse.json({ pendingMigration: true, ...base });
      }
      throw linksError;
    }

    // Assignment map for this channel. WhatsApp column exists since
    // 001; channel column arrives with 087, so tolerate its absence.
    const assignments: Record<string, string | null> = {};
    const assignQuery =
      channel === "whatsapp"
        ? db
            .from("conversations")
            .select("id, assigned_agent_id")
            .eq("account_id", ctx.accountId)
            .limit(1000)
        : db
            .from("channel_conversations")
            .select("id, assigned_agent_id")
            .eq("account_id", ctx.accountId)
            .eq("channel", channel)
            .limit(1000);
    const { data: rows, error: assignError } = await assignQuery;
    if (assignError && !isMissingLabelsTable(assignError)) {
      throw assignError;
    }
    for (const row of rows ?? []) {
      assignments[row.id as string] =
        (row.assigned_agent_id as string | null) ?? null;
    }

    return NextResponse.json({
      pendingMigration: Boolean(assignError),
      ...base,
      labels: labels ?? [],
      links: links ?? [],
      assignments,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("agent");
    const input = validateLabelInput(await request.json().catch(() => ({})));
    if (!input) {
      return NextResponse.json({ error: "invalid_label" }, { status: 400 });
    }
    const { data, error } = await labelsDb()
      .from("labels")
      .insert({
        account_id: ctx.accountId,
        name: input.name,
        color: input.color,
        created_by: ctx.userId,
      })
      .select("id, name, color")
      .single();
    if (error) {
      if (isMissingLabelsTable(error)) {
        return NextResponse.json({ pendingMigration: true }, { status: 409 });
      }
      if (error.code === "23505") {
        return NextResponse.json({ error: "duplicate_name" }, { status: 409 });
      }
      throw error;
    }
    return NextResponse.json({ label: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requireRole("agent");
    const body = await request.json().catch(() => ({}));
    const input = validateLabelInput(body);
    if (!input || typeof body.id !== "string") {
      return NextResponse.json({ error: "invalid_label" }, { status: 400 });
    }
    const { data, error } = await labelsDb()
      .from("labels")
      .update({ name: input.name, color: input.color })
      .eq("id", body.id)
      .eq("account_id", ctx.accountId)
      .select("id, name, color")
      .maybeSingle();
    if (error) {
      if (isMissingLabelsTable(error)) {
        return NextResponse.json({ pendingMigration: true }, { status: 409 });
      }
      if (error.code === "23505") {
        return NextResponse.json({ error: "duplicate_name" }, { status: 409 });
      }
      throw error;
    }
    if (!data) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    return NextResponse.json({ label: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await requireRole("agent");
    const id = new URL(request.url).searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "missing_id" }, { status: 400 });
    }
    // Links cascade via FK.
    const { error } = await labelsDb()
      .from("labels")
      .delete()
      .eq("id", id)
      .eq("account_id", ctx.accountId);
    if (error) {
      if (isMissingLabelsTable(error)) {
        return NextResponse.json({ pendingMigration: true }, { status: 409 });
      }
      throw error;
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
