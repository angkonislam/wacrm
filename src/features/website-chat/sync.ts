// [CUSTOM — Angkon's fork] Phase 2 #3: Website live chat.
// Server-side helpers for the PUBLIC widget API (service role,
// every query account-scoped via the site key's integration).
// Visitor identity = client-generated UUID in localStorage;
// name+phone capture creates/links a CRM contact by phone so
// the customer can be followed up on WhatsApp later.

import type { SupabaseClient } from "@supabase/supabase-js";
import { findExistingContact, isUniqueViolation } from "@/lib/contacts/dedupe";
// [CUSTOM EDIT] PWA push (Chatwoot-gap #6)
import { notifyAccountPush } from "@/features/pwa-push/server";
import {
  matchCommentRule,
  normalizePhone,
  parseWidgetConfig,
  type CommentRule,
  type WebsiteWidgetConfig,
} from "./logic";
// [CUSTOM EDIT] Automation Rules (Chatwoot-gap #3): away/keyword
// auto-reply when no per-channel FAQ rule matched (legacy
// specific rule wins, so a visitor never gets two bot replies).
import { runAutomationRules } from "@/features/automation-rules/engine";
// [CUSTOM EDIT] Reports CSAT keyword rating capture (Chatwoot-gap #4).
import { maybeCaptureKeywordRating } from "@/features/reports/csat";
// [CUSTOM EDIT] AI Sales Agent (feature 6 of 8): hook, OFF by default.
import { dispatchAiSalesInbound } from "@/features/ai-sales-agent/server";


export interface WebsiteIntegration {
  id: string;
  accountId: string;
  enabled: boolean;
  siteKey: string;
  config: WebsiteWidgetConfig;
  createdBy: string | null;
}

/** Load the website integration for a public site key. */
export async function loadWebsiteIntegration(
  db: SupabaseClient,
  siteKey: string,
): Promise<WebsiteIntegration | null> {
  const { data, error } = await db
    .from("channel_integrations")
    .select("id, account_id, enabled, external_id, config, created_by")
    .eq("channel", "website")
    .eq("external_id", siteKey)
    .maybeSingle();
  if (error || !data) return null;
  return {
    id: data.id as string,
    accountId: data.account_id as string,
    enabled: Boolean(data.enabled),
    siteKey,
    config: parseWidgetConfig(data.config),
    createdBy: (data.created_by as string | null) ?? null,
  };
}

export interface WebsiteConversation {
  id: string;
  contactId: string | null;
  displayName: string | null;
  isNew: boolean;
}

/**
 * Read-only lookup (2026-12-29 greeting-only fix): page load /
 * poll / name+number submit must NOT create a CRM thread. A
 * conversation is created only when the visitor sends their
 * first real message (see ensureConversation callers).
 */
export async function findConversation(
  db: SupabaseClient,
  integration: WebsiteIntegration,
  visitorId: string,
): Promise<WebsiteConversation | null> {
  const { data: existing } = await db
    .from("channel_conversations")
    .select("id, contact_id, display_name")
    .eq("account_id", integration.accountId)
    .eq("channel", "website")
    .eq("external_user_id", visitorId)
    .maybeSingle();
  if (!existing) return null;
  return {
    id: existing.id as string,
    contactId: (existing.contact_id as string | null) ?? null,
    displayName: (existing.display_name as string | null) ?? null,
    isNew: false,
  };
}

/**
 * Find-or-create the visitor's conversation. Called ONLY on
 * the first real visitor message; the bot greeting is then
 * inserted ahead of it so the thread reads naturally. Before
 * that the widget shows the greeting as a local bubble only.
 */
export async function ensureConversation(
  db: SupabaseClient,
  integration: WebsiteIntegration,
  visitorId: string,
  pageUrl: string | null,
): Promise<WebsiteConversation> {
  const existing = await findConversation(db, integration, visitorId);
  if (existing) {
    if (pageUrl) {
      await db
        .from("channel_conversations")
        .update({ page_url: pageUrl })
        .eq("id", existing.id)
        .eq("account_id", integration.accountId);
    }
    return existing;
  }

  const { data: created, error } = await db
    .from("channel_conversations")
    .insert({
      account_id: integration.accountId,
      channel: "website",
      integration_id: integration.id,
      external_user_id: visitorId,
      page_url: pageUrl,
      last_message_text: integration.config.greeting.slice(0, 200),
      last_message_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error || !created) throw error ?? new Error("conversation_create_failed");

  await db.from("channel_messages").insert({
    account_id: integration.accountId,
    conversation_id: created.id,
    channel: "website",
    direction: "outbound",
    sender_type: "bot",
    content_text: integration.config.greeting,
    source: "website_greeting",
    status: "sent",
  });
  return {
    id: created.id as string,
    contactId: null,
    displayName: null,
    isNew: true,
  };
}

/**
 * Name+phone capture: upsert a CRM contact by normalized phone
 * and link it to the conversation. Returns contact id or null.
 *
 * [CUSTOM EDIT] 2026-12-29 live bug fix: exact `phone =` lookup
 * missed format variants (+6012… stored vs 6012… typed), the
 * insert then hit the UNIQUE (account_id, phone_normalized)
 * index and silently returned null, so messages failed with
 * contact_required. Use the shared dedupe lookup (same as
 * Woo/WhatsApp) + unique-violation retry. Owner fallback must
 * be profiles.user_id (auth id) — contacts.user_id FKs
 * auth.users, NOT profiles.id. Conversation link errors are
 * checked so a failed link never reports success.
 */
export async function captureContact(
  db: SupabaseClient,
  integration: WebsiteIntegration,
  conversationId: string | null,
  name: string,
  phoneRaw: string,
): Promise<string | null> {
  // [CUSTOM EDIT] Phone country code: keep E.164 '+' form.
  const digits = normalizePhone(phoneRaw);
  const phone = phoneRaw.trim().startsWith("+") ? `+${digits}` : digits;
  if (!digits) return null;

  const existing = await findExistingContact(db, integration.accountId, phoneRaw);
  let contactId = existing?.id;
  if (!contactId) {
    let userId = integration.createdBy;
    if (!userId) {
      const { data: owner } = await db
        .from("profiles")
        .select("user_id")
        .eq("account_id", integration.accountId)
        .eq("account_role", "owner")
        .limit(1)
        .maybeSingle();
      userId = (owner?.user_id as string | undefined) ?? null;
    }
    if (!userId) return null;
    const { data: inserted, error } = await db
      .from("contacts")
      .insert({
        user_id: userId,
        account_id: integration.accountId,
        name: name || null,
        phone,
      })
      .select("id")
      .single();
    if (error || !inserted) {
      if (!isUniqueViolation(error)) return null;
      const retry = await findExistingContact(db, integration.accountId, phoneRaw);
      if (!retry) return null;
      contactId = retry.id;
    } else {
      contactId = inserted.id as string;
    }
  } else if (name && !existing?.name) {
    await db
      .from("contacts")
      .update({ name })
      .eq("id", contactId)
      .eq("account_id", integration.accountId);
  }

  if (!conversationId) return contactId;
  const { error: linkError } = await db
    .from("channel_conversations")
    .update({ contact_id: contactId, display_name: name || null })
    .eq("id", conversationId)
    .eq("account_id", integration.accountId);
  if (linkError) return null;
  return contactId;
}

/**
 * Store an inbound visitor message; if an FAQ keyword rule
 * matches, store + return the bot auto-reply too.
 */
export async function storeVisitorMessage(
  db: SupabaseClient,
  integration: WebsiteIntegration,
  conversationId: string,
  text: string,
  pageUrl: string | null,
  // [CUSTOM EDIT] Attachments: visitor image/file uploads.
  attachments: import("@/features/attachments/logic").ChannelAttachment[] = [],
): Promise<{ botReply: string | null }> {
  const now = new Date().toISOString();
  await db.from("channel_messages").insert({
    account_id: integration.accountId,
    conversation_id: conversationId,
    channel: "website",
    direction: "inbound",
    sender_type: "customer",
    content_text: text || null,
    attachments,
    source: "website",
    status: "sent",
  });
  // [CUSTOM EDIT] PWA push: new website-chat message (fail-safe).
  void notifyAccountPush({
    accountId: integration.accountId,
    event: "message",
    channel: "website",
    preview: text,
    url: "/website",
    tag: `wacrm-website-${conversationId}`,
  });

  // [CUSTOM EDIT] CSAT keyword rating (fail-safe): a lone
  // "1".."5" in the widget answers a pending rating request.
  await maybeCaptureKeywordRating(db, {
    accountId: integration.accountId, channel: "website",
    channelConversationId: conversationId, text,
  });

  const { data: conv } = await db
    .from("channel_conversations")
    // [CUSTOM EDIT] contact_id for the automation opt-out check.
    .select("unread_count, contact_id")
    .eq("id", conversationId)
    .eq("account_id", integration.accountId)
    .maybeSingle();
  await db
    .from("channel_conversations")
    .update({
      last_message_text: (text || (attachments.length ? "📎 Attachment" : "")).slice(0, 200),
      last_message_at: now,
      last_customer_message_at: now,
      unread_count: ((conv?.unread_count as number) ?? 0) + 1,
      status: "open",
      ...(pageUrl ? { page_url: pageUrl } : {}),
    })
    .eq("id", conversationId)
    .eq("account_id", integration.accountId);

  await db
    .from("channel_integrations")
    .update({ last_event_at: now, last_event_type: "website_message" })
    .eq("id", integration.id);

  // FAQ keyword auto-reply (rules channel='website').
  const { data: rules } = await db
    .from("comment_automation_rules")
    .select("id, keyword, post_id, dm_reply_text, public_reply_text, enabled")
    .eq("account_id", integration.accountId)
    .eq("channel", "website")
    .eq("enabled", true);
  const rule = matchCommentRule((rules ?? []) as CommentRule[], text, "");
  if (!rule) {
    // [CUSTOM EDIT] Automation Rules: fail-safe, never throws.
    let automationReply: string | null = null;
    await runAutomationRules(db, {
      accountId: integration.accountId,
      channel: "website",
      conversationKey: conversationId,
      contactId: (conv?.contact_id as string | null) ?? null,
      text,
      send: async (replyText, kind) => {
        const { error } = await db.from("channel_messages").insert({
          account_id: integration.accountId,
          conversation_id: conversationId,
          channel: "website",
          direction: "outbound",
          sender_type: "bot",
          content_text: replyText,
          source: `automation_${kind}`,
          status: "sent",
        });
        if (error) return false;
        await db
          .from("channel_conversations")
          .update({
            last_message_text: replyText.slice(0, 200),
            last_message_at: new Date().toISOString(),
          })
          .eq("id", conversationId)
          .eq("account_id", integration.accountId);
        automationReply = replyText;
        return true;
      },
    });
    if (automationReply) return { botReply: automationReply };
    // [CUSTOM EDIT] AI Sales Agent (feature 6 of 8): FAQ keyword
    // rules above ran first; AI only on no-match. Draft mode
    // stores a staff draft and returns no botReply. Never
    // throws; OFF by default.
    let aiReply: string | null = null;
    await dispatchAiSalesInbound({
      db,
      accountId: integration.accountId,
      channel: "website",
      conversationId,
      inboundText: text,
      senderType: "customer",
      send: async (replyText) => {
        aiReply = replyText;
        return true;
      },
    });
    if (!aiReply) return { botReply: null };
    await db.from("channel_messages").insert({
      account_id: integration.accountId,
      conversation_id: conversationId,
      channel: "website",
      direction: "outbound",
      sender_type: "bot",
      content_text: aiReply,
      source: "ai_sales_agent",
      status: "sent",
    });
    await db
      .from("channel_conversations")
      .update({
        last_message_text: (aiReply as string).slice(0, 200),
        last_message_at: new Date().toISOString(),
      })
      .eq("id", conversationId)
      .eq("account_id", integration.accountId);
    return { botReply: aiReply };
  }

  await db.from("channel_messages").insert({
    account_id: integration.accountId,
    conversation_id: conversationId,
    channel: "website",
    direction: "outbound",
    sender_type: "bot",
    content_text: rule.dm_reply_text,
    source: "website_faq",
    status: "sent",
  });
  await db
    .from("channel_conversations")
    .update({
      last_message_text: rule.dm_reply_text.slice(0, 200),
      last_message_at: new Date().toISOString(),
    })
    .eq("id", conversationId)
    .eq("account_id", integration.accountId);
  return { botReply: rule.dm_reply_text };
}
