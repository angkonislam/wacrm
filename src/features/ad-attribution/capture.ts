// [CUSTOM — Angkon's fork] Ad Attribution.
// Server-side capture helpers (service-role or session client —
// every query is explicitly account-scoped). ALL of these are
// best-effort and graceful pre-migration: when migration 094 has
// not applied yet (PR preview sharing the live DB), capture simply
// no-ops and the calling flow (widget, Woo sync, comment-to-DM)
// behaves exactly as before.

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  hasAttribution,
  isMissingAttribution,
  parseAttributionInput,
  type Attribution,
} from './logic';

type Table = 'contacts' | 'orders' | 'channel_conversations';

/**
 * First-touch write: set `attribution` only when the row has none
 * yet. Never overwrites, never throws. Returns true when written.
 */
export async function applyFirstTouch(
  db: SupabaseClient,
  table: Table,
  accountId: string,
  rowId: string,
  attribution: Attribution | null | undefined
): Promise<boolean> {
  const incoming = parseAttributionInput(attribution);
  if (!incoming || !rowId) return false;
  try {
    const { data, error } = await db
      .from(table)
      .select('attribution')
      .eq('id', rowId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (error || !data) return false; // incl. pre-094 missing column
    if (hasAttribution(parseAttributionInput(data.attribution))) {
      return false; // first touch already stored — keep it forever
    }
    const { error: updateError } = await db
      .from(table)
      .update({ attribution: incoming })
      .eq('id', rowId)
      .eq('account_id', accountId)
      .is('attribution', null);
    return !updateError;
  } catch {
    return false;
  }
}

export const applyFirstTouchToContact = (
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  attribution: Attribution | null | undefined
) => applyFirstTouch(db, 'contacts', accountId, contactId, attribution);

export const applyFirstTouchToConversation = (
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  attribution: Attribution | null | undefined
) =>
  applyFirstTouch(
    db,
    'channel_conversations',
    accountId,
    conversationId,
    attribution
  );

/**
 * Probe whether orders.attribution exists yet, so Woo order inserts
 * never touch the column pre-migration (sync must not break in the
 * preview/deploy window).
 */
export async function ordersAttributionReady(
  db: SupabaseClient,
  accountId: string
): Promise<boolean> {
  try {
    const { error } = await db
      .from('orders')
      .select('attribution')
      .eq('account_id', accountId)
      .limit(1);
    return !error;
  } catch {
    return false;
  }
}

export interface CommentRuleWithCampaign {
  id: string;
  keyword: string;
  post_id: string | null;
  dm_reply_text: string;
  public_reply_text: string | null;
  enabled: boolean;
  campaign_tag: string | null;
}

/**
 * Load enabled comment-to-DM rules incl. the campaign tag, falling
 * back to the pre-094 column set so automation keeps working in
 * previews before the migration lands.
 */
export async function loadCommentRules(
  db: SupabaseClient,
  accountId: string,
  channel: string
): Promise<CommentRuleWithCampaign[]> {
  const base =
    'id, keyword, post_id, dm_reply_text, public_reply_text, enabled';
  const withTag = await db
    .from('comment_automation_rules')
    .select(`${base}, campaign_tag`)
    .eq('account_id', accountId)
    .eq('channel', channel)
    .eq('enabled', true);
  if (!withTag.error) {
    return (withTag.data ?? []) as unknown as CommentRuleWithCampaign[];
  }
  if (!isMissingAttribution(withTag.error)) return [];
  const fallback = await db
    .from('comment_automation_rules')
    .select(base)
    .eq('account_id', accountId)
    .eq('channel', channel)
    .eq('enabled', true);
  return ((fallback.data ?? []) as Record<string, unknown>[]).map(
    (row) =>
      ({ ...row, campaign_tag: null }) as unknown as CommentRuleWithCampaign
  );
}
