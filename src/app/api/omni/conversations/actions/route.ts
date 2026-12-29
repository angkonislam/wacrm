// [CUSTOM — Angkon's fork] Conversation actions: archive /
// unarchive / delete / mark read / mark unread, bulk, every
// channel. Delete = owner/admin only (requireRole admin covers
// owner+admin); the rest agent+. Account-scoped always.
import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  minRoleForAction,
  parseActionRequest,
  tableForChannel,
  updateForAction,
} from "@/features/conversation-actions/logic";

export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const parsed = parseActionRequest(await request.json().catch(() => null));
    if (!parsed) {
      return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    }
    const ctx = await requireRole(minRoleForAction(parsed.action));
    const db = supabaseAdmin();
    const update = updateForAction(parsed.action, new Date().toISOString());

    // Group ids by table (whatsapp vs channel tables).
    const byTable = new Map<string, string[]>();
    for (const item of parsed.items) {
      const table = tableForChannel(item.channel);
      byTable.set(table, [...(byTable.get(table) ?? []), item.id]);
    }
    let affected = 0;
    for (const [table, ids] of byTable) {
      const query = update
        ? db.from(table).update(update)
        : db.from(table).delete();
      const { data, error } = await query
        .eq("account_id", ctx.accountId)
        .in("id", ids)
        .select("id");
      if (error) throw error;
      affected += data?.length ?? 0;
    }
    return NextResponse.json({ ok: true, affected });
  } catch (err) {
    return toErrorResponse(err);
  }
}
