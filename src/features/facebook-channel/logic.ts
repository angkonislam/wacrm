// [CUSTOM — Angkon's fork] Phase 2 #1: Facebook channel.
// Pure logic: Meta webhook signature verification, payload
// parsing (Messenger messages + Page feed comments), comment
// keyword matching, and the 24h reply-window rule. No DB, no
// network — unit-tested with fixtures in logic.test.ts.

import { createHmac, timingSafeEqual } from "node:crypto";

export {
  REPLY_WINDOW_MS,
  isWithinPrivateReplyWindow,
  isWithinReplyWindow,
} from "./window";

/** Meta sends `X-Hub-Signature-256: sha256=<hex hmac of raw body>`. */
export function verifyMetaSignature(
  rawBody: string,
  appSecret: string | null | undefined,
  signatureHeader: string | null,
): boolean {
  // Fail closed: without META_APP_SECRET nothing is trusted.
  if (!appSecret || !signatureHeader) return false;
  const expected =
    "sha256=" +
    createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader.trim());
  return a.length === b.length && timingSafeEqual(a, b);
}

export function generateVerifyToken(): string {
  // Shown in Settings for the Meta app webhook setup; the
  // signature check is the real lock, this just proves ownership
  // during Meta's GET challenge.
  return (
    "wacrm_" +
    Array.from({ length: 24 }, () =>
      "abcdefghijklmnopqrstuvwxyz0123456789".charAt(
        Math.floor(Math.random() * 36),
      ),
    ).join("")
  );
}

import { parseMetaAttachments, type ChannelAttachment } from "../attachments/logic";

export interface InboundMessengerMessage {
  kind: "message";
  pageId: string;
  psid: string;
  text: string | null;
  messageId: string | null;
  timestampMs: number | null;
  isEcho: boolean;
  // [CUSTOM EDIT] Attachments: inbound image/file list.
  attachments: ChannelAttachment[];
}

export interface InboundComment {
  kind: "comment";
  pageId: string;
  postId: string;
  commentId: string;
  commenterId: string;
  commenterName: string | null;
  text: string;
  createdTimeSec: number | null;
}

export type FacebookEvent = InboundMessengerMessage | InboundComment;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Parse a Meta webhook payload (`object: "page"`). Messenger
 * events arrive in entry[].messaging[]; post comments arrive in
 * entry[].changes[] with field "feed", item "comment", verb
 * "add". Everything else is ignored (acked by the route).
 */
export function parseFacebookEvents(payload: unknown): FacebookEvent[] {
  const root = asRecord(payload);
  if (!root || root.object !== "page") return [];
  const entries = Array.isArray(root.entry) ? root.entry : [];
  const events: FacebookEvent[] = [];

  for (const rawEntry of entries) {
    const entry = asRecord(rawEntry);
    if (!entry) continue;
    const pageId = asString(entry.id) ?? "";

    const messaging = Array.isArray(entry.messaging) ? entry.messaging : [];
    for (const rawMsg of messaging) {
      const msg = asRecord(rawMsg);
      if (!msg) continue;
      const sender = asRecord(msg.sender);
      const message = asRecord(msg.message);
      const psid = asString(sender?.id);
      if (!psid || !message) continue;
      events.push({
        kind: "message",
        pageId,
        psid,
        text: asString(message.text),
        messageId: asString(message.mid),
        timestampMs:
          typeof msg.timestamp === "number" ? msg.timestamp : null,
        isEcho: message.is_echo === true,
        attachments: parseMetaAttachments(message),
      });
    }

    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    for (const rawChange of changes) {
      const change = asRecord(rawChange);
      if (!change || change.field !== "feed") continue;
      const value = asRecord(change.value);
      if (!value) continue;
      if (value.item !== "comment" || value.verb !== "add") continue;
      const from = asRecord(value.from);
      const commentId = asString(value.comment_id);
      const postId = asString(value.post_id);
      const commenterId = asString(from?.id);
      const text = asString(value.message);
      if (!commentId || !postId || !commenterId || !text) continue;
      // The Page's own comments must never trigger automation.
      if (commenterId === pageId) continue;
      events.push({
        kind: "comment",
        pageId,
        postId,
        commentId,
        commenterId,
        commenterName: asString(from?.name),
        text,
        createdTimeSec:
          typeof value.created_time === "number" ? value.created_time : null,
      });
    }
  }
  return events;
}

export interface CommentRule {
  id: string;
  keyword: string;
  post_id: string | null;
  dm_reply_text: string;
  public_reply_text: string | null;
  enabled: boolean;
  // [CUSTOM EDIT] Ad Attribution (migration 094): optional
  // campaign tag applied to touched contact/conversation.
  campaign_tag?: string | null;
}

/**
 * Keyword match: case-insensitive whole-word/phrase contains.
 * A rule with post_id set only fires on that post/video — this
 * is how a different keyword per video works. Post-specific
 * rules win over any-post rules; first match wins.
 */
export function matchCommentRule(
  rules: CommentRule[],
  commentText: string,
  postId: string,
): CommentRule | null {
  const haystack = ` ${commentText.toLowerCase()} `;
  const matches = (rule: CommentRule) => {
    if (!rule.enabled) return false;
    const keyword = rule.keyword.trim().toLowerCase();
    if (!keyword) return false;
    return haystack.includes(keyword);
  };
  return (
    rules.find((r) => r.post_id === postId && matches(r)) ??
    rules.find((r) => !r.post_id && matches(r)) ??
    null
  );
}

export function isMissingChannelTable(error: unknown): boolean {
  const e = asRecord(error);
  const message = `${asString(e?.message) ?? ""} ${asString(e?.code) ?? ""}`;
  return /channel_integrations|channel_conversations|channel_messages|comment_automation_rules|42P01|PGRST205/.test(
    message,
  );
}
