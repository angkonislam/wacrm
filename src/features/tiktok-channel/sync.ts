// [CUSTOM — Angkon's fork] Phase 2 #4: TikTok channel.
// Server-only DB ingest for verified TikTok DM webhook events +
// DM keyword auto-reply + CRM contact creation. Called by
// src/app/api/tiktok/webhook/[accountId]/route.ts AFTER the
// TikTok-Signature check. Service-role client (no user
// session on a webhook), every query scoped by accountId —
// same discipline as the Facebook channel / WooCommerce sync.
// Reuses the channel-agnostic tables from migration 082.

import type { SupabaseClient } from "@supabase/supabase-js";
// [CUSTOM EDIT] Attachments
import { mirrorInboundAttachments } from "@/features/attachments/server";
import { attachmentPreview } from "@/features/attachments/logic";
// [CUSTOM EDIT] PWA push (Chatwoot-gap #6)
import { notifyAccountPush } from "@/features/pwa-push/server";
import {
  matchCommentRule,
  type CommentRule,
  type TikTokEvent,
} from "./logic";
import { sendTikTokText } from "./api";
// [CUSTOM EDIT] Automation Rules (Chatwoot-gap #3): away/keyword
// auto-reply when no per-channel TikTok rule matched (legacy
// specific rule wins, so a customer never gets two bot replies).
import { runAutomationRules } from "@/features/automation-rules/engine";
// [CUSTOM EDIT] Reports CSAT keyword rating capture (Chatwoot-gap #4).
import { maybeCaptureKeywordRating } from "@/features/reports/csat";
// [CUSTOM EDIT] AI Sales Agent (feature 6 of 8): DM hook, OFF by default.
import { dispatchAiSalesInbound } from "@/features/ai-sales-agent/server";


export interface TikTokIntegration {
  id: string;
  enabled: boolean;
  external_id: string | null;
  display_name: string | null;
  access_token_encrypted: string | null;
  verify_token: string | null;
  created_by: string | null;
}

async function upsertConversation(
  db: SupabaseClient,
  accountId: string,
  integrationId: string,
  externalUserId: string,
  displayName: string | null,
  externalConversationId: string | null,
): Promise<{ id: string; contactId: string | null }> {
  const { data: existing } = await db
    .from("channel_conversations")
    .select("id, display_name, contact_id")
    .eq("account_id", accountId)
    .eq("channel", "tiktok")
    .eq("external_user_id", externalUserId)
    .maybeSingle();
  if (existing) {
    const patch: Record<string, unknown> = {};
    if (displayName && !existing.display_name) patch.display_name = displayName;
    if (externalConversationId) {
      // Migration 084 column; ignore failure while it is pending.
      patch.external_conversation_id = externalConversationId;
    }
    if (Object.keys(patch).length > 0) {
      const { error: patchError } = await db
        .from("channel_conversations")
        .update(patch)
        .eq("id", existing.id)
        .eq("account_id", accountId);
      if (patchError && patch.display_name) {
        await db
          .from("channel_conversations")
          .update({ display_name: patch.display_name })
          .eq("id", existing.id)
          .eq("account_id", accountId);
      }
    }
    return {
      id: existing.id as string,
      contactId: (existing.contact_id as string | null) ?? null,
    };
  }
  const insertRow = (withConversationId: boolean) =>
    db
      .from("channel_conversations")
      .insert({
        account_id: accountId,
        channel: "tiktok",
        integration_id: integrationId,
        external_user_id: externalUserId,
        display_name: displayName,
        ...(withConversationId && externalConversationId
          ? { external_conversation_id: externalConversationId }
          : {}),
      })
      .select("id, contact_id")
      .single();
  let { data, error } = await insertRow(true);
  if (error && /external_conversation_id/.test(error.message)) {
    // Migration 084 pending — conversation still works, reply
    // sends wait until the column lands.
    ({ data, error } = await insertRow(false));
  }
  if (error || !data) {
    // Unique race: another delivery created it first.
    const { data: retry } = await db
      .from("channel_conversations")
      .select("id, contact_id")
      .eq("account_id", accountId)
      .eq("channel", "tiktok")
      .eq("external_user_id", externalUserId)
      .single();
    if (!retry) throw error;
    return {
      id: retry.id as string,
      contactId: (retry.contact_id as string | null) ?? null,
    };
  }
  return { id: data.id as string, contactId: null };
}

/**
 * Find-or-create the CRM contact for a TikTok user
 * (migration 084: contacts.tiktok_id, unique per account;
 * phone stays '' — the BSUID precedent from migration 040, so
 * WhatsApp broadcast never sees a fake number). Links the
 * conversation to the contact. Graceful pre-merge: if 084 has
 * not landed yet, contact creation is skipped and the
 * conversation still works.
 */
async function ensureContact(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  existingContactId: string | null,
  tiktokUserId: string,
  username: string | null,
  ownerUserId: string | null,
): Promise<void> {
  if (existingContactId) return;
  try {
    const { data: existing, error: findError } = await db
      .from("contacts")
      .select("id, name, tiktok_username")
      .eq("account_id", accountId)
      .eq("tiktok_id", tiktokUserId)
      .maybeSingle();
    if (findError) return; // 084 pending — skip quietly
    let contactId = existing?.id as string | undefined;
    if (existing && username && !existing.tiktok_username) {
      await db
        .from("contacts")
        .update({ tiktok_username: username })
        .eq("id", existing.id)
        .eq("account_id", accountId);
    }
    if (!contactId) {
      let userId = ownerUserId;
      if (!userId) {
        const { data: owner } = await db
          .from("profiles")
          .select("id")
          .eq("account_id", accountId)
          .eq("account_role", "owner")
          .limit(1)
          .maybeSingle();
        userId = (owner?.id as string | undefined) ?? null;
      }
      if (!userId) return;
      const { data, error } = await db
        .from("contacts")
        .insert({
          user_id: userId,
          account_id: accountId,
          name: username ? `@${username}` : null,
          phone: "",
          tiktok_id: tiktokUserId,
          tiktok_username: username,
        })
        .select("id")
        .single();
      if (error || !data) {
        // Unique race: another delivery created it first.
        const { data: retry } = await db
          .from("contacts")
          .select("id")
          .eq("account_id", accountId)
          .eq("tiktok_id", tiktokUserId)
          .maybeSingle();
        contactId = retry?.id as string | undefined;
      } else {
        contactId = data.id as string;
      }
    }
    if (contactId) {
      await db
        .from("channel_conversations")
        .update({ contact_id: contactId })
        .eq("id", conversationId)
        .eq("account_id", accountId);
    }
  } catch {
    // Contact creation must never break message ingest.
  }
}

async function recordMessage(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  fields: {
    direction: "inbound" | "outbound";
    sender_type: "customer" | "agent" | "bot";
    content_text: string | null;
    source: string;
    external_message_id: string | null;
    post_id?: string | null;
    comment_id?: string | null;
    status?: string;
    attachments?: unknown; // [CUSTOM EDIT] Attachments (098)
  },
): Promise<boolean> {
  const { error } = await db.from("channel_messages").insert({
    account_id: accountId,
    conversation_id: conversationId,
    channel: "tiktok",
    ...fields,
  });
  // 23505 = replay of an already-recorded message; treat as done.
  if (error && error.code !== "23505") throw error;
  // [CUSTOM EDIT] PWA push: new inbound customer message (fail-safe).
  if (!error && fields.direction === "inbound" && fields.sender_type === "customer") {
    void notifyAccountPush({
      accountId,
      event: "message",
      channel: "tiktok",
      preview: fields.content_text,
      url: "/tiktok",
      tag: `wacrm-tiktok-${conversationId}`,
    });
  }
  return !error;
}

async function touchConversation(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  text: string | null,
  customerMessage: boolean,
) {
  const now = new Date().toISOString();
  const { data } = await db
    .from("channel_conversations")
    .select("unread_count")
    .eq("id", conversationId)
    .eq("account_id", accountId)
    .maybeSingle();
  await db
    .from("channel_conversations")
    .update({
      last_message_text: text?.slice(0, 200) ?? null,
      last_message_at: now,
      ...(customerMessage
        ? {
            last_customer_message_at: now,
            unread_count: ((data?.unread_count as number) ?? 0) + 1,
          }
        : {}),
    })
    .eq("id", conversationId)
    .eq("account_id", accountId);
}


export async function ingestTikTokEvent(
  db: SupabaseClient,
  accountId: string,
  integration: TikTokIntegration,
  accessToken: string | null,
  event: TikTokEvent,
): Promise<{ handled: string }> {
  if (event.isEcho) return { handled: "echo_ignored" };

  const conversation = await upsertConversation(
    db,
    accountId,
    integration.id,
    event.userId,
    event.username ? `@${event.username}` : null,
    event.conversationId,
  );
  const attachments = await mirrorInboundAttachments(db, accountId, event.attachments);
  const inserted = await recordMessage(db, accountId, conversation.id, {
    direction: "inbound",
    sender_type: "customer",
    content_text: event.text,
    source: "dm",
    external_message_id: event.messageId,
    attachments,
  });
  if (!inserted) return { handled: "message_replay" };
  await touchConversation(db, accountId, conversation.id, attachmentPreview(event.text, attachments), true);
  // [CUSTOM EDIT] CSAT keyword rating (fail-safe).
  await maybeCaptureKeywordRating(db, {
    accountId, channel: "tiktok",
    channelConversationId: conversation.id, text: event.text,
  });
  await ensureContact(
    db,
    accountId,
    conversation.id,
    conversation.contactId,
    event.userId,
    event.username,
    integration.created_by,
  );

  // DM keyword auto-reply (TikTok has no comment-to-DM path —
  // rules fire on inbound DMs only, e.g. customer writes
  // "দাম" and gets the price automatically).
  if (!event.text || !accessToken || !integration.external_id || !event.conversationId) {
    return { handled: "message" };
  }
  const { data: rules } = await db
    .from("comment_automation_rules")
    .select("id, keyword, post_id, dm_reply_text, public_reply_text, enabled")
    .eq("account_id", accountId)
    .eq("channel", "tiktok")
    .eq("enabled", true);
  const rule = matchCommentRule((rules ?? []) as CommentRule[], event.text, "");
  if (!rule) {
    // [CUSTOM EDIT] Automation Rules: fail-safe, never throws.
    const businessId = integration.external_id;
    const tiktokConversationId = event.conversationId;
    if (!businessId || !tiktokConversationId) return { handled: "message" };
    const automation = await runAutomationRules(db, {
      accountId,
      channel: "tiktok",
      conversationKey: conversation.id,
      contactId: conversation.contactId,
      text: event.text,
      send: async (replyText, kind) => {
        const sent = await sendTikTokText(
          accessToken,
          businessId,
          tiktokConversationId,
          replyText,
        );
        await recordMessage(db, accountId, conversation.id, {
          direction: "outbound",
          sender_type: "bot",
          content_text: replyText,
          source: `automation_${kind}`,
          external_message_id: sent.messageId,
          status: sent.ok ? "sent" : "failed",
        });
        if (sent.ok) {
          await touchConversation(db, accountId, conversation.id, replyText, false);
        }
        return sent.ok;
      },
    });
    if (automation.sent) {
      return { handled: `automation_${automation.kind}` };
    }
    // [CUSTOM EDIT] AI Sales Agent (feature 6 of 8): keyword
    // rules above ran first; AI only on no-match. Never throws;
    // OFF by default. 48h window checked inside dispatch.
    const ai = await dispatchAiSalesInbound({
      db,
      accountId,
      channel: "tiktok",
      conversationId: conversation.id,
      inboundText: event.text,
      senderType: "customer",
      lastCustomerMessageAt: new Date().toISOString(),
      send: async (text) => {
        if (!accessToken || !integration.external_id || !event.conversationId) {
          return false;
        }
        const sent = await sendTikTokText(
          accessToken,
          integration.external_id,
          event.conversationId,
          text,
        );
        await recordMessage(db, accountId, conversation.id, {
          direction: "outbound",
          sender_type: "bot",
          content_text: text,
          source: "ai_sales_agent",
          external_message_id: sent.messageId,
          status: sent.ok ? "sent" : "failed",
        });
        if (sent.ok) {
          await touchConversation(db, accountId, conversation.id, text, false);
        }
        return sent.ok;
      },
    });
    return { handled: ai.handled ? `ai_${ai.outcome}` : "message" };
  }

  const sent = await sendTikTokText(
    accessToken,
    integration.external_id,
    event.conversationId,
    rule.dm_reply_text,
  );
  await recordMessage(db, accountId, conversation.id, {
    direction: "outbound",
    sender_type: "bot",
    content_text: rule.dm_reply_text,
    source: "dm_auto_reply",
    external_message_id: sent.messageId,
    status: sent.ok ? "sent" : "failed",
  });
  if (sent.ok) {
    await touchConversation(db, accountId, conversation.id, rule.dm_reply_text, false);
  }
  return { handled: "dm_auto_reply" };
}
