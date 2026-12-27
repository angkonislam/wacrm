// [CUSTOM — Angkon's fork]
// Server helpers for labels + team assign. Service-role client with
// explicit account scoping on every query (082 channel pattern);
// role checks happen in the routes via requireRole.

import { supabaseAdmin } from "@/lib/flows/admin-client";
import type { LabelChannel, TeamMember } from "./logic";

export function labelsDb() {
  return supabaseAdmin();
}

export async function listMembers(accountId: string): Promise<TeamMember[]> {
  const { data } = await labelsDb()
    .from("profiles")
    .select("user_id, full_name, account_role")
    .eq("account_id", accountId)
    .order("created_at", { ascending: true });
  return (data ?? []).map((row) => ({
    user_id: row.user_id as string,
    full_name: (row.full_name as string | null) ?? "",
    role: row.account_role as string,
  }));
}

/** True when the conversation exists in this account on this channel. */
export async function conversationInAccount(
  accountId: string,
  channel: LabelChannel,
  conversationId: string,
): Promise<boolean> {
  const db = labelsDb();
  const query =
    channel === "whatsapp"
      ? db
          .from("conversations")
          .select("id")
          .eq("id", conversationId)
          .eq("account_id", accountId)
      : db
          .from("channel_conversations")
          .select("id")
          .eq("id", conversationId)
          .eq("account_id", accountId)
          .eq("channel", channel);
  const { data } = await query.maybeSingle();
  return Boolean(data);
}
