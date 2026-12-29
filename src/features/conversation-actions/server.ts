// [CUSTOM — Angkon's fork] Channel conversation list fetch with
// archived filter + pre-migration fallback (101 pending: retry
// without archived_at so lists never break in deploy window).
import type { SupabaseClient } from "@supabase/supabase-js";

export async function fetchChannelConversations(
  db: SupabaseClient,
  accountId: string,
  channel: string,
  select: string,
  archived: boolean,
) {
  const build = (withArchived: boolean) => {
    let q = db
      .from("channel_conversations")
      .select(withArchived ? `${select}, archived_at` : select)
      .eq("account_id", accountId)
      .eq("channel", channel);
    if (withArchived) {
      q = archived ? q.not("archived_at", "is", null) : q.is("archived_at", null);
    }
    return q.order("last_message_at", { ascending: false, nullsFirst: false }).limit(200);
  };
  let result = await build(true);
  if (result.error && /archived_at/.test(result.error.message ?? "")) {
    result = await build(false);
  }
  return result;
}
