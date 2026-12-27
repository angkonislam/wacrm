// [CUSTOM — Angkon's fork]
// CSAT server helpers (Chatwoot-gap #4): token creation/hash,
// rating capture (link + keyword). Server-only — uses the
// service-role client passed in by API routes / webhook hooks.
// Every function is fail-safe for the pre-089 preview state
// (missing tables) where noted.

import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  CSAT_TOKEN_TTL_DAYS,
  csatTokenState,
  isMissingCsatTable,
  parseKeywordRating,
  type ReportChannel,
} from './logic';

export function hashCsatToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newCsatToken(): string {
  return randomBytes(32).toString('base64url');
}

export interface CreatedCsatRequest {
  id: string;
  token: string;
  expiresAt: string;
}

/** Create a pending rating request. Returns null when migration
 *  089 is not applied yet (preview) — callers surface a pending
 *  notice instead of crashing. Throws on other DB errors. */
export async function createCsatRequest(
  db: SupabaseClient,
  input: {
    accountId: string;
    channel: ReportChannel;
    conversationId?: string | null;
    channelConversationId?: string | null;
    contactId?: string | null;
    requestedBy?: string | null;
    source: 'manual' | 'auto';
  }
): Promise<CreatedCsatRequest | null> {
  const token = newCsatToken();
  const expiresAt = new Date(
    Date.now() + CSAT_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();
  const { data, error } = await db
    .from('csat_requests')
    .insert({
      account_id: input.accountId,
      channel: input.channel,
      conversation_id: input.conversationId ?? null,
      channel_conversation_id: input.channelConversationId ?? null,
      contact_id: input.contactId ?? null,
      token_hash: hashCsatToken(token),
      requested_by: input.requestedBy ?? null,
      source: input.source,
      expires_at: expiresAt,
    })
    .select('id')
    .single();
  if (error) {
    if (isMissingCsatTable(error)) return null;
    throw error;
  }
  return { id: data.id as string, token, expiresAt };
}

export type RecordRatingResult =
  | { ok: true }
  | {
      ok: false;
      state: 'answered' | 'expired' | 'invalid' | 'pending_migration';
    };

/** Record a rating against a request row, enforcing one-time +
 *  expiry. The status flip is conditional (pending -> answered)
 *  so two concurrent submissions cannot both win; the UNIQUE
 *  request_id on csat_ratings is the backstop. */
export async function recordCsatRating(
  db: SupabaseClient,
  request: {
    id: string;
    account_id: string;
    status: string;
    expires_at: string;
  },
  input: { rating: number; comment?: string | null; source: 'link' | 'keyword' }
): Promise<RecordRatingResult> {
  const state = csatTokenState({
    status: request.status,
    expiresAt: request.expires_at,
  });
  if (state !== 'pending') return { ok: false, state };

  const { data: claimed, error: claimError } = await db
    .from('csat_requests')
    .update({ status: 'answered', answered_at: new Date().toISOString() })
    .eq('id', request.id)
    .eq('status', 'pending')
    .select('id');
  if (claimError) {
    if (isMissingCsatTable(claimError)) {
      return { ok: false, state: 'pending_migration' };
    }
    throw claimError;
  }
  if (!claimed || claimed.length === 0) {
    // Lost the race — someone/something answered first.
    return { ok: false, state: 'answered' };
  }
  const { error } = await db.from('csat_ratings').insert({
    account_id: request.account_id,
    request_id: request.id,
    rating: input.rating,
    comment: input.comment?.trim() ? input.comment.trim().slice(0, 1000) : null,
    source: input.source,
  });
  if (error) {
    // Roll the claim back so the customer can retry.
    await db
      .from('csat_requests')
      .update({ status: 'pending', answered_at: null })
      .eq('id', request.id);
    throw error;
  }
  return { ok: true };
}

/**
 * Keyword capture: if the inbound text is a lone "1".."5" AND a
 * rating request is pending (unexpired) for this conversation,
 * record it. Never throws — webhook/ingest paths must not break
 * because of CSAT (including pre-089 missing tables).
 */
export async function maybeCaptureKeywordRating(
  db: SupabaseClient,
  input: {
    accountId: string;
    channel: ReportChannel;
    conversationId?: string | null;
    channelConversationId?: string | null;
    text: string | null | undefined;
  }
): Promise<boolean> {
  try {
    const rating = parseKeywordRating(input.text);
    if (rating === null) return false;
    let query = db
      .from('csat_requests')
      .select('id, account_id, status, expires_at')
      .eq('account_id', input.accountId)
      .eq('channel', input.channel)
      .eq('status', 'pending')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1);
    query = input.conversationId
      ? query.eq('conversation_id', input.conversationId)
      : query.eq('channel_conversation_id', input.channelConversationId ?? '');
    const { data, error } = await query.maybeSingle();
    if (error || !data) return false;
    const result = await recordCsatRating(db, data, {
      rating,
      source: 'keyword',
    });
    return result.ok;
  } catch {
    return false;
  }
}

/** Is auto-send-on-close enabled? Default OFF, also OFF when
 *  migration 089 is pending or no settings row exists. */
export async function isCsatAutoSendEnabled(
  db: SupabaseClient,
  accountId: string
): Promise<boolean> {
  try {
    const { data, error } = await db
      .from('csat_settings')
      .select('auto_send_on_close')
      .eq('account_id', accountId)
      .maybeSingle();
    if (error || !data) return false;
    return data.auto_send_on_close === true;
  } catch {
    return false;
  }
}
