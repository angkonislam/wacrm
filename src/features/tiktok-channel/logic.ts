// [CUSTOM — Angkon's fork] Phase 2 #4: TikTok channel.
// Pure logic: TikTok webhook signature verification + DM
// payload parsing + keyword matching for DM auto-replies.
// No DB, no network — unit-tested in logic.test.ts.
//
// TikTok Business Messaging API facts baked in here (checked
// against business-api.tiktok.com docs, 2026-12-26):
// - Webhook events: im_receive_msg (customer DM),
//   im_send_msg (our own sends echoed back), im_mark_read_msg.
// - Body: { client_key, event, create_time, user_openid,
//   content } where content is a JSON *string* holding
//   from/to usernames, unique_identifier, conversation_id,
//   message_id, timestamp (ms), type, text.body.
// - Signature header `TikTok-Signature: t=<unix>,s=<hex>`
//   where s = HMAC-SHA256(app_secret, "<t>.<raw body>").
// - There is NO comment-to-DM path in this API for our region:
//   rules here fire on inbound DMs only, never on comments.

import { createHmac, timingSafeEqual } from "node:crypto";

export {
  generateVerifyToken,
  isMissingChannelTable,
  matchCommentRule,
  type CommentRule,
} from "../facebook-channel/logic";
export {
  TIKTOK_REPLY_WINDOW_MS,
  isWithinReplyWindow,
} from "./window";

/** Reject signatures older than this (replay protection). */
export const SIGNATURE_MAX_AGE_SEC = 5 * 60;

/**
 * Verify `TikTok-Signature: t=<unix seconds>,s=<hex hmac>`.
 * Fail-closed: without TIKTOK_APP_SECRET nothing is trusted.
 */
export function verifyTikTokSignature(
  rawBody: string,
  appSecret: string | null | undefined,
  signatureHeader: string | null,
  now: Date = new Date(),
): boolean {
  if (!appSecret || !signatureHeader) return false;
  let timestamp: string | null = null;
  let signature: string | null = null;
  for (const part of signatureHeader.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === "t") timestamp = value;
    if (key === "s") signature = value;
  }
  if (!timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(now.getTime() / 1000 - ts) > SIGNATURE_MAX_AGE_SEC) {
    return false;
  }
  const expected = createHmac("sha256", appSecret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature.toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}

import type { ChannelAttachment } from "../attachments/logic";

export interface InboundTikTokMessage {
  kind: "message";
  /** Business account open_id the event belongs to. */
  businessId: string;
  /** Stable per-user id (unique_identifier) — contact key. */
  userId: string;
  username: string | null;
  /** Needed to reply via /business/message/send/. */
  conversationId: string | null;
  text: string | null;
  messageId: string | null;
  timestampMs: number | null;
  /** im_send_msg echo of our own message — never automate. */
  isEcho: boolean;
  messageType: string | null;
  // [CUSTOM EDIT] Attachments: best-effort media extraction.
  attachments: ChannelAttachment[];
}

export type TikTokEvent = InboundTikTokMessage;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Parse a TikTok Business Messaging webhook payload.
 * Only im_receive_msg / im_send_msg produce events; everything
 * else (read receipts, auto-message setting changes, unknown
 * events) is acked and ignored by the route.
 */
export function parseTikTokEvents(payload: unknown): TikTokEvent[] {
  const root = asRecord(payload);
  if (!root) return [];
  const event = asString(root.event);
  if (event !== "im_receive_msg" && event !== "im_send_msg") return [];
  const businessId = asString(root.user_openid) ?? "";

  let content: Record<string, unknown> | null = null;
  if (typeof root.content === "string") {
    try {
      content = asRecord(JSON.parse(root.content));
    } catch {
      return [];
    }
  } else {
    content = asRecord(root.content);
  }
  if (!content) return [];

  const isEcho = event === "im_send_msg";
  // For inbound DMs the customer is `from`; for echoes of our
  // own sends the customer is `to`.
  const userId =
    asString(content.unique_identifier) ??
    asString(asRecord(isEcho ? content.to_user : content.from_user)?.id);
  if (!userId) return [];

  const textObj = asRecord(content.text);
  return [
    {
      kind: "message",
      attachments: parseTikTokAttachments(content),
      businessId,
      userId,
      username: asString(isEcho ? content.to : content.from),
      conversationId: asString(content.conversation_id),
      text: asString(textObj?.body),
      messageId: asString(content.message_id),
      timestampMs:
        typeof content.timestamp === "number" ? content.timestamp : null,
      isEcho,
      messageType: asString(content.type),
    },
  ];
}

/** [CUSTOM EDIT] Attachments: TikTok media payloads vary by
 * region/API version; extract any image/file URL fields
 * present (image_url, file_url, media_url, url, thumb_url). */
export function parseTikTokAttachments(
  content: Record<string, unknown>,
): ChannelAttachment[] {
  const type = typeof content.type === "string" ? content.type.toLowerCase() : "";
  const candidates = [
    content.image_url, content.file_url, content.media_url,
    content.url, content.thumb_url,
    (content.image as Record<string, unknown> | undefined)?.url,
    (content.file as Record<string, unknown> | undefined)?.url,
  ];
  const url = candidates.find(
    (v): v is string => typeof v === "string" && /^https?:\/\//.test(v),
  );
  if (!url || type === "text") return [];
  const isImage = type.includes("image") || /\.(jpe?g|png|webp|gif)(\?|$)/i.test(url);
  return [{
    name: url.split(/[?#]/)[0].split("/").pop()?.slice(0, 200) || "tiktok-attachment",
    mime: isImage ? "image/jpeg" : "application/octet-stream",
    size: null,
    url,
    kind: isImage ? "image" : "file",
  }];
}
