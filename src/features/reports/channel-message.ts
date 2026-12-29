// [CUSTOM — Angkon's fork]
// Insert a channel agent reply with sender_id stamped for
// per-staff reports (Chatwoot-gap #4, migration 089). Pre-089
// (preview sharing the live DB) the column does not exist yet,
// so retry once without it instead of failing the reply.

import type { SupabaseClient } from '@supabase/supabase-js';

export async function insertChannelAgentMessage(
  db: SupabaseClient,
  row: Record<string, unknown> & { sender_id: string }
): Promise<{ error: { message: string; code?: string } | null }> {
  const first = await db.from('channel_messages').insert(row);
  if (!first.error) return { error: null };
  const message = `${first.error.code ?? ''} ${first.error.message}`;
  if (!/sender_id|attachments|error_detail|42703|PGRST204/.test(message)) {
    return { error: first.error };
  }
  const withoutSender = { ...row };
  delete (withoutSender as Record<string, unknown>).sender_id;
  // [CUSTOM EDIT] Attachments: pre-098 preview DB fallback.
  delete (withoutSender as Record<string, unknown>).attachments;
  // [CUSTOM EDIT] Meta profile/reply: pre-103 fallback.
  delete (withoutSender as Record<string, unknown>).error_detail;
  const retry = await db.from('channel_messages').insert(withoutSender);
  return { error: retry.error };
}
