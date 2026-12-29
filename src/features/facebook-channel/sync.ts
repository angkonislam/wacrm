// [CUSTOM — Angkon's fork] Phase 2 #1: Facebook channel.
// Server-only DB ingest for verified Facebook webhook events +
// comment automation. Called by
// src/app/api/facebook/webhook/[accountId]/route.ts AFTER the
// X-Hub-Signature-256 check. Service-role client (no user
// session on a webhook), every query scoped by accountId —
// same discipline as WooCommerce sync.

import type { SupabaseClient } from "@supabase/supabase-js";
// [CUSTOM EDIT] PWA push (Chatwoot-gap #6)
import { notifyAccountPush } from "@/features/pwa-push/server";
import {
  isWithinPrivateReplyWindow,
  matchCommentRule,
  type CommentRule,
  type FacebookEvent,
} from "./logic";
import {
  sendMessengerText,
  sendPrivateReply,
  sendPublicCommentReply,
} from "./graph";
// [CUSTOM EDIT] Automation Rules (Chatwoot-gap #3): away/keyword
// auto-reply on Messenger DMs (comments keep comment-to-DM above).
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
// [CUSTOM EDIT] Attachments: mirror inbound media to storage.
import { mirrorInboundAttachments } from "@/features/attachments/server";
import { attachmentPreview } from "@/features/attachments/logic";

export interface FacebookIntegration {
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
): Promise<string> {
  const { data: existing } = await db
    .from("channel_conversations")
    .select("id, display_name")
    .eq("account_id", accountId)
    .eq("channel", "facebook")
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
    return existing.id as string;
  }
  const { data, error } = await db
    .from("channel_conversations")
    .insert({
      account_id: accountId,
      channel: "facebook",
      integration_id: integrationId,
      external_user_id: externalUserId,
      display_name: displayName,
    })
    .select("id")
    .single();
  if (error || !data) {
    // Unique race: another delivery created it first.
    const { data: retry } = await db
      .from("channel_conversations")
      .select("id")
      .eq("account_id", accountId)
      .eq("channel", "facebook")
      .eq("external_user_id", externalUserId)
      .single();
    if (!retry) throw error;
    return retry.id as string;
  }
  return data.id as string;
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
    channel: "facebook",
    ...fields,
  });
  // 23505 = replay of an already-recorded message; treat as done.
  if (error && error.code !== "23505") throw error;
  // [CUSTOM EDIT] PWA push: new inbound customer message (fail-safe).
  if (!error && fields.direction === "inbound" && fields.sender_type === "customer") {
    void notifyAccountPush({
      accountId,
      event: "message",
      channel: "facebook",
      preview: fields.content_text,
      url: "/facebook",
      tag: `wacrm-facebook-${conversationId}`,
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

export async function ingestFacebookEvent(
  db: SupabaseClient,
  accountId: string,
  integration: FacebookIntegration,
  pageToken: string | null,
  event: FacebookEvent,
): Promise<{ handled: string }> {
  if (event.kind === "message") {
    if (event.isEcho) return { handled: "echo_ignored" };
    const conversationId = await upsertConversation(
      db,
      accountId,
      integration.id,
      event.psid,
      null,
    );
    const attachments = await mirrorInboundAttachments(db, accountId, event.attachments);
    const inserted = await recordMessage(db, accountId, conversationId, {
      direction: "inbound",
      sender_type: "customer",
      content_text: event.text,
      source: "messenger",
      external_message_id: event.messageId,
      attachments,
    });
    if (inserted) {
      await touchConversation(db, accountId, conversationId, attachmentPreview(event.text, attachments), true);
      // [CUSTOM EDIT] Automation Rules: fail-safe, never throws.
      if (event.text && pageToken) {
        const automation = await runAutomationRules(db, {
          accountId,
          channel: "facebook",
          conversationKey: conversationId,
          text: event.text,
          send: async (replyText, kind) => {
            const sent = await sendMessengerText(pageToken, event.psid, replyText);
            await recordMessage(db, accountId, conversationId, {
              direction: "outbound",
              sender_type: "bot",
              content_text: replyText,
              source: `automation_${kind}`,
              external_message_id: sent.messageId,
              status: sent.ok ? "sent" : "failed",
            });
            if (sent.ok) {
              await touchConversation(db, accountId, conversationId, replyText, false);
            }
            return sent.ok;
          },
        });
        if (automation.sent) return { handled: `automation_${automation.kind}` };
      }
      // [CUSTOM EDIT] CSAT keyword rating (fail-safe).
      await maybeCaptureKeywordRating(db, {
        accountId, channel: "facebook",
        channelConversationId: conversationId, text: event.text,
      });
      // [CUSTOM EDIT] AI Sales Agent (feature 6 of 8): after the
      // DM is recorded (echoes already ignored above). Comment
      // keyword automation below keeps precedence for comments.
      // Never throws; OFF by default.
      if (event.text) {
        const ai = await dispatchAiSalesInbound({
          db,
          accountId,
          channel: "facebook",
          conversationId,
          inboundText: event.text,
          senderType: "customer",
          lastCustomerMessageAt: new Date().toISOString(),
          send: async (text) => {
            if (!pageToken) return false;
            const sent = await sendMessengerText(pageToken, event.psid, text);
            await recordMessage(db, accountId, conversationId, {
              direction: "outbound",
              sender_type: "bot",
              content_text: text,
              source: "ai_sales_agent",
              external_message_id: sent.messageId,
              status: sent.ok ? "sent" : "failed",
            });
            if (sent.ok) {
              await touchConversation(db, accountId, conversationId, text, false);
            }
            return sent.ok;
          },
        });
        if (ai.handled) return { handled: `ai_${ai.outcome}` };
      }
    }
    return { handled: inserted ? "message" : "message_replay" };
  }

  // Post comment: record it, then run keyword automation.
  const conversationId = await upsertConversation(
    db,
    accountId,
    integration.id,
    event.commenterId,
    event.commenterName,
  );
  const inserted = await recordMessage(db, accountId, conversationId, {
    direction: "inbound",
    sender_type: "customer",
    content_text: event.text,
    source: "comment",
    external_message_id: `comment:${event.commentId}`,
    post_id: event.postId,
    comment_id: event.commentId,
  });
  if (!inserted) return { handled: "comment_replay" };
  await touchConversation(db, accountId, conversationId, event.text, true);

  // [CUSTOM EDIT] Ad Attribution: rules incl. campaign_tag,
  // graceful pre-094.
  const rules = await loadCommentRules(db, accountId, "facebook");
  const rule = matchCommentRule(rules as CommentRule[], event.text, event.postId);
  if (!rule) return { handled: "comment" };
  // [CUSTOM EDIT] Ad Attribution: campaign tag = first touch on
  // the thread and its linked contact (orders inherit it later).
  const ruleAttribution = manualCampaignAttribution(
    rule.campaign_tag,
    "facebook",
    "facebook",
    "comment_dm",
  );
  if (ruleAttribution) {
    await applyFirstTouchToConversation(
      db,
      accountId,
      conversationId,
      ruleAttribution,
    );
    const { data: conv } = await db
      .from("channel_conversations")
      .select("contact_id")
      .eq("id", conversationId)
      .eq("account_id", accountId)
      .maybeSingle();
    if (conv?.contact_id) {
      await applyFirstTouchToContact(
        db,
        accountId,
        conv.contact_id as string,
        ruleAttribution,
      );
    }
  }
  if (!pageToken) return { handled: "comment" };

  // Comment-to-DM private reply (one per comment, 7 days).
  if (isWithinPrivateReplyWindow(event.createdTimeSec)) {
    const dm = await sendPrivateReply(pageToken, event.commentId, rule.dm_reply_text);
    await recordMessage(db, accountId, conversationId, {
      direction: "outbound",
      sender_type: "bot",
      content_text: rule.dm_reply_text,
      source: "comment_dm",
      external_message_id: dm.messageId,
      post_id: event.postId,
      comment_id: event.commentId,
      status: dm.ok ? "sent" : "failed",
    });
    if (dm.ok) {
      await touchConversation(db, accountId, conversationId, rule.dm_reply_text, false);
    }
  }
  if (rule.public_reply_text) {
    await sendPublicCommentReply(pageToken, event.commentId, rule.public_reply_text);
  }
  return { handled: "comment_automation" };
}
