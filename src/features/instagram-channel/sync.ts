// [CUSTOM — Angkon's fork] Phase 2 #2: Instagram channel.
// Server-only DB ingest for verified Instagram webhook events +
// comment automation + CRM contact creation. Called by
// src/app/api/instagram/webhook/[accountId]/route.ts AFTER the
// X-Hub-Signature-256 check. Service-role client (no user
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
  type InstagramEvent,
} from "./logic";
import {
  sendIgPrivateReply,
  sendIgPublicCommentReply,
  sendInstagramText,
} from "./graph";
// [CUSTOM EDIT] Automation Rules (Chatwoot-gap #3): away/keyword
// auto-reply on IG DMs (comments keep comment-to-DM below).
import { runAutomationRules } from "@/features/automation-rules/engine";
// [CUSTOM EDIT] Reports CSAT keyword rating capture (Chatwoot-gap #4).
import { maybeCaptureKeywordRating } from "@/features/reports/csat";
// [CUSTOM EDIT] AI Sales Agent (feature 6 of 8): DM hook, OFF by default.
import { dispatchAiSalesInbound } from "@/features/ai-sales-agent/server";

// [CUSTOM EDIT] Ad Attribution: rule campaign tag -> first touch.
import {
  applyFirstTouchToContact,
  applyFirstTouchToConversation,
  loadCommentRules,
} from "@/features/ad-attribution/capture";
import { manualCampaignAttribution } from "@/features/ad-attribution/logic";

export interface InstagramIntegration {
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
): Promise<{ id: string; contactId: string | null }> {
  const { data: existing } = await db
    .from("channel_conversations")
    .select("id, display_name, contact_id")
    .eq("account_id", accountId)
    .eq("channel", "instagram")
    .eq("external_user_id", externalUserId)
    .maybeSingle();
  if (existing) {
    if (displayName && !existing.display_name) {
      await db
        .from("channel_conversations")
        .update({ display_name: displayName })
        .eq("id", existing.id)
        .eq("account_id", accountId);
    }
    return {
      id: existing.id as string,
      contactId: (existing.contact_id as string | null) ?? null,
    };
  }
  const { data, error } = await db
    .from("channel_conversations")
    .insert({
      account_id: accountId,
      channel: "instagram",
      integration_id: integrationId,
      external_user_id: externalUserId,
      display_name: displayName,
    })
    .select("id, contact_id")
    .single();
  if (error || !data) {
    // Unique race: another delivery created it first.
    const { data: retry } = await db
      .from("channel_conversations")
      .select("id, contact_id")
      .eq("account_id", accountId)
      .eq("channel", "instagram")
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
 * Find-or-create the CRM contact for an Instagram user
 * (migration 083: contacts.instagram_id, unique per account;
 * phone stays '' — the BSUID precedent from migration 040, so
 * WhatsApp broadcast never sees a fake number). Links the
 * conversation to the contact. Graceful pre-merge: if 083 has
 * not landed yet, contact creation is skipped and the
 * conversation still works.
 */
async function ensureContact(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  existingContactId: string | null,
  igsid: string,
  username: string | null,
  ownerUserId: string | null,
): Promise<void> {
  if (existingContactId) return;
  try {
    const { data: existing, error: findError } = await db
      .from("contacts")
      .select("id, name, instagram_username")
      .eq("account_id", accountId)
      .eq("instagram_id", igsid)
      .maybeSingle();
    if (findError) return; // 083 pending — skip quietly
    let contactId = existing?.id as string | undefined;
    if (existing && username && !existing.instagram_username) {
      await db
        .from("contacts")
        .update({ instagram_username: username })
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
          instagram_id: igsid,
          instagram_username: username,
        })
        .select("id")
        .single();
      if (error || !data) {
        // Unique race: another delivery created it first.
        const { data: retry } = await db
          .from("contacts")
          .select("id")
          .eq("account_id", accountId)
          .eq("instagram_id", igsid)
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
    channel: "instagram",
    ...fields,
  });
  // 23505 = replay of an already-recorded message; treat as done.
  if (error && error.code !== "23505") throw error;
  // [CUSTOM EDIT] PWA push: new inbound customer message (fail-safe).
  if (!error && fields.direction === "inbound" && fields.sender_type === "customer") {
    void notifyAccountPush({
      accountId,
      event: "message",
      channel: "instagram",
      preview: fields.content_text,
      url: "/instagram",
      tag: `wacrm-instagram-${conversationId}`,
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

export async function ingestInstagramEvent(
  db: SupabaseClient,
  accountId: string,
  integration: InstagramIntegration,
  pageToken: string | null,
  event: InstagramEvent,
): Promise<{ handled: string }> {
  if (event.kind === "mention") {
    // Recorded via last_event_type by the route; Meta offers no
    // DM path for mentions, so nothing is sent.
    return { handled: "mention" };
  }

  if (event.kind === "message") {
    if (event.isEcho) return { handled: "echo_ignored" };
    const conversation = await upsertConversation(
      db,
      accountId,
      integration.id,
      event.igsid,
      null,
    );
    const attachments = await mirrorInboundAttachments(db, accountId, event.attachments);
    const inserted = await recordMessage(db, accountId, conversation.id, {
      direction: "inbound",
      sender_type: "customer",
      content_text: event.text,
      source: event.source,
      external_message_id: event.messageId,
      post_id: event.storyId,
      attachments,
    });
    if (inserted) {
      await touchConversation(db, accountId, conversation.id, attachmentPreview(event.text, attachments), true);
      // [CUSTOM EDIT] CSAT keyword rating (fail-safe).
      await maybeCaptureKeywordRating(db, {
        accountId, channel: "instagram",
        channelConversationId: conversation.id, text: event.text,
      });
      await ensureContact(
        db,
        accountId,
        conversation.id,
        conversation.contactId,
        event.igsid,
        null,
        integration.created_by,
      );
      // [CUSTOM EDIT] Automation Rules: fail-safe, never throws.
      if (event.text && pageToken) {
        const automation = await runAutomationRules(db, {
          accountId,
          channel: "instagram",
          conversationKey: conversation.id,
          contactId: conversation.contactId,
          text: event.text,
          send: async (replyText, kind) => {
            const sent = await sendInstagramText(pageToken, event.igsid, replyText);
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
        if (automation.sent) return { handled: `automation_${automation.kind}` };
      }
    }
    // [CUSTOM EDIT] AI Sales Agent (feature 6 of 8): DMs only
    // (not story mentions), after recording; comment keyword
    // automation below keeps precedence for comments. Never
    // throws; OFF by default.
    if (inserted && event.source === "dm" && event.text) {
      const ai = await dispatchAiSalesInbound({
        db,
        accountId,
        channel: "instagram",
        conversationId: conversation.id,
        inboundText: event.text,
        senderType: "customer",
        lastCustomerMessageAt: new Date().toISOString(),
        send: async (text) => {
          if (!pageToken) return false;
          const sent = await sendInstagramText(pageToken, event.igsid, text);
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
      if (ai.handled) return { handled: `ai_${ai.outcome}` };
    }
    return {
      handled: inserted
        ? event.source === "dm"
          ? "message"
          : event.source
        : "message_replay",
    };
  }

  // Post/Reel comment: record it, create contact, run keyword
  // automation (different keyword per media id — standing rule).
  const conversation = await upsertConversation(
    db,
    accountId,
    integration.id,
    event.commenterId,
    event.commenterUsername ? `@${event.commenterUsername}` : null,
  );
  const inserted = await recordMessage(db, accountId, conversation.id, {
    direction: "inbound",
    sender_type: "customer",
    content_text: event.text,
    source: "comment",
    external_message_id: `comment:${event.commentId}`,
    post_id: event.mediaId,
    comment_id: event.commentId,
  });
  if (!inserted) return { handled: "comment_replay" };
  await touchConversation(db, accountId, conversation.id, event.text, true);
  await ensureContact(
    db,
    accountId,
    conversation.id,
    conversation.contactId,
    event.commenterId,
    event.commenterUsername,
    integration.created_by,
  );

  // [CUSTOM EDIT] Ad Attribution: rules incl. campaign_tag,
  // graceful pre-094.
  const rules = await loadCommentRules(db, accountId, "instagram");
  const rule = matchCommentRule(
    rules as CommentRule[],
    event.text,
    event.mediaId,
  );
  if (!rule) return { handled: "comment" };
  // [CUSTOM EDIT] Ad Attribution: campaign tag = first touch on
  // the thread + the contact ensureContact just created/linked.
  const ruleAttribution = manualCampaignAttribution(
    rule.campaign_tag,
    "instagram",
    "instagram",
    "comment_dm",
  );
  if (ruleAttribution) {
    await applyFirstTouchToConversation(
      db,
      accountId,
      conversation.id,
      ruleAttribution,
    );
    const { data: conv } = await db
      .from("channel_conversations")
      .select("contact_id")
      .eq("id", conversation.id)
      .eq("account_id", accountId)
      .maybeSingle();
    const contactId =
      (conv?.contact_id as string | null) ?? conversation.contactId;
    if (contactId) {
      await applyFirstTouchToContact(
        db,
        accountId,
        contactId,
        ruleAttribution,
      );
    }
  }
  if (!pageToken) return { handled: "comment" };

  // Comment-to-DM private reply (one per comment; Meta enforces
  // the 7-day window — IG comment webhooks carry no timestamp,
  // so we always attempt and record Meta's verdict).
  const dm = await sendIgPrivateReply(pageToken, event.commentId, rule.dm_reply_text);
  await recordMessage(db, accountId, conversation.id, {
    direction: "outbound",
    sender_type: "bot",
    content_text: rule.dm_reply_text,
    source: "comment_dm",
    external_message_id: dm.messageId,
    post_id: event.mediaId,
    comment_id: event.commentId,
    status: dm.ok ? "sent" : "failed",
  });
  if (dm.ok) {
    await touchConversation(db, accountId, conversation.id, rule.dm_reply_text, false);
  }
  if (rule.public_reply_text) {
    await sendIgPublicCommentReply(pageToken, event.commentId, rule.public_reply_text);
  }
  return { handled: "comment_automation" };
}
