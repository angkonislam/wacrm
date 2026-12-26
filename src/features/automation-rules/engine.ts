// [CUSTOM — Angkon's fork]
// Automation Rules (Chatwoot-gap #3): server engine. Called from
// each channel's inbound ingest (WhatsApp webhook, Facebook /
// Instagram / TikTok sync, Website widget) AFTER the inbound
// message is stored. Service-role client, every query scoped by
// accountId.
//
// FAIL-SAFE CONTRACT: this function never throws. Any error
// (migration 088 pending, DB hiccup, send failure) returns
// { sent: false, reason } so webhook acknowledgement and message
// ingest are never broken by automation. See README.md.

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  decideAutomation,
  isMissingAutomationTable,
  parseSettings,
  rowToRule,
  type AutomationChannel,
  type KeywordRule,
} from './logic';

export interface AutomationRunInput {
  accountId: string;
  channel: AutomationChannel;
  /** WhatsApp conversations.id or channel_conversations.id. */
  conversationKey: string;
  /** CRM contact if known; otherwise resolved from the channel
   *  conversation (non-WhatsApp) for the opt-out check. */
  contactId?: string | null;
  text: string;
  isEcho?: boolean;
  /** Customer's latest inbound time; defaults to now (the message
   *  that triggered us), which keeps the reply window open. */
  lastCustomerMessageAt?: string | Date | null;
  now?: Date;
  /** Channel-specific send + record. Return true only if sent. */
  send: (replyText: string, kind: 'away' | 'keyword') => Promise<boolean>;
}

export interface AutomationRunResult {
  sent: boolean;
  kind: 'away' | 'keyword' | null;
  reason: string;
}

const NONE = (reason: string): AutomationRunResult => ({
  sent: false,
  kind: null,
  reason,
});

/**
 * Atomically claim the cooldown slot for (conversation, rule).
 * Insert wins the first time; later, a conditional UPDATE only
 * succeeds when the last send is older than the cooldown — so two
 * concurrent webhook deliveries cannot both send. Returns the
 * claimed timestamp, or null when still cooling down / on error
 * (fail closed: no claim, no send, no spam).
 */
async function claimCooldown(
  db: SupabaseClient,
  input: AutomationRunInput,
  ruleKey: string,
  cooldownHours: number,
  now: Date
): Promise<string | null> {
  if (cooldownHours <= 0) return now.toISOString();
  const claimedAt = now.toISOString();
  const cutoff = new Date(
    now.getTime() - cooldownHours * 60 * 60 * 1000
  ).toISOString();
  const key = {
    account_id: input.accountId,
    channel: input.channel,
    conversation_key: input.conversationKey,
    rule_key: ruleKey,
  };
  const { error: insertError } = await db
    .from('automation_reply_state')
    .insert({ ...key, last_sent_at: claimedAt });
  if (!insertError) return claimedAt;
  if (insertError.code !== '23505') {
    if (!isMissingAutomationTable(insertError)) {
      console.error(
        '[automation-rules] cooldown claim failed:',
        insertError.message
      );
    }
    return null;
  }
  const { data, error } = await db
    .from('automation_reply_state')
    .update({ last_sent_at: claimedAt })
    .eq('account_id', key.account_id)
    .eq('channel', key.channel)
    .eq('conversation_key', key.conversation_key)
    .eq('rule_key', key.rule_key)
    .lt('last_sent_at', cutoff)
    .select('last_sent_at');
  if (error) {
    console.error('[automation-rules] cooldown claim failed:', error.message);
    return null;
  }
  return data && data.length > 0 ? claimedAt : null;
}

/** Send failed after claiming: rewind the claim so the next
 *  inbound message can retry instead of waiting out the cooldown.
 *  Only rewinds our own claim (matched by timestamp). */
async function releaseCooldown(
  db: SupabaseClient,
  input: AutomationRunInput,
  ruleKey: string,
  claimedAt: string
): Promise<void> {
  try {
    await db
      .from('automation_reply_state')
      .update({ last_sent_at: new Date(0).toISOString() })
      .eq('account_id', input.accountId)
      .eq('channel', input.channel)
      .eq('conversation_key', input.conversationKey)
      .eq('rule_key', ruleKey)
      .eq('last_sent_at', claimedAt);
  } catch {
    // Best effort only.
  }
}

async function resolveOptedOut(
  db: SupabaseClient,
  input: AutomationRunInput
): Promise<boolean> {
  try {
    let contactId = input.contactId ?? null;
    if (!contactId && input.channel !== 'whatsapp') {
      const { data } = await db
        .from('channel_conversations')
        .select('contact_id')
        .eq('id', input.conversationKey)
        .eq('account_id', input.accountId)
        .maybeSingle();
      contactId = (data?.contact_id as string | null) ?? null;
    }
    if (!contactId) return false;
    const { data, error } = await db
      .from('contacts')
      .select('marketing_opt_in')
      .eq('id', contactId)
      .eq('account_id', input.accountId)
      .maybeSingle();
    if (error) return false; // pre-079 etc. — do not block replies
    return data?.marketing_opt_in === 'opted_out';
  } catch {
    return false;
  }
}

export async function runAutomationRules(
  db: SupabaseClient,
  input: AutomationRunInput
): Promise<AutomationRunResult> {
  try {
    if (input.isEcho) return NONE('echo');
    if (!input.text.trim()) return NONE('no_text');
    const now = input.now ?? new Date();

    const [settingsRes, rulesRes] = await Promise.all([
      db
        .from('automation_settings')
        .select('*')
        .eq('account_id', input.accountId)
        .maybeSingle(),
      db
        .from('automation_keyword_rules')
        .select('*')
        .eq('account_id', input.accountId)
        .eq('enabled', true)
        .order('created_at', { ascending: true }),
    ]);
    if (settingsRes.error || rulesRes.error) {
      const err = settingsRes.error ?? rulesRes.error;
      if (err && isMissingAutomationTable(err))
        return NONE('pending_migration');
      console.error('[automation-rules] load failed:', err?.message);
      return NONE('load_failed');
    }
    const settings = parseSettings(
      settingsRes.data as Record<string, unknown> | null
    );
    const rules: KeywordRule[] = (rulesRes.data ?? []).map((row) =>
      rowToRule(row as Record<string, unknown>)
    );
    // Nothing configured: skip the opt-out lookup entirely.
    if (!settings.awayEnabled && rules.length === 0)
      return NONE('not_configured');

    const optedOut = await resolveOptedOut(db, input);
    const decision = decideAutomation({
      settings,
      rules,
      channel: input.channel,
      text: input.text,
      now,
      lastCustomerMessageAt: input.lastCustomerMessageAt ?? now,
      optedOut,
      isEcho: input.isEcho,
    });
    if (decision.action === 'none') return NONE(decision.reason);

    const kind = decision.action;
    const ruleKey = kind === 'away' ? 'away' : decision.rule.id;
    const cooldownHours =
      kind === 'away'
        ? settings.awayCooldownHours
        : decision.rule.cooldownHours;
    const claimedAt = await claimCooldown(
      db,
      input,
      ruleKey,
      cooldownHours,
      now
    );
    if (!claimedAt) return NONE('cooldown');

    let sent = false;
    try {
      sent = await input.send(decision.replyText, kind);
    } catch (err) {
      console.error('[automation-rules] send failed:', err);
      sent = false;
    }
    if (!sent) {
      if (cooldownHours > 0) {
        await releaseCooldown(db, input, ruleKey, claimedAt);
      }
      return NONE('send_failed');
    }
    return { sent: true, kind, reason: decision.reason };
  } catch (err) {
    // Fail-safe: automation must never break webhook ack / ingest.
    console.error('[automation-rules] run failed:', err);
    return NONE('error');
  }
}
