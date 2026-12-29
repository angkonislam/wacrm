// [CUSTOM — Angkon's fork] Phase 2 #2: Instagram channel.
// Pure logic: webhook payload parsing (IG DMs, comments on
// posts/Reels, story replies/mentions). Signature check, keyword
// matching and the 24h window are shared with the Facebook
// channel (same Meta rules) — imported, not duplicated.
// No DB, no network — unit-tested in logic.test.ts.

export {
  generateVerifyToken,
  isMissingChannelTable,
  matchCommentRule,
  verifyMetaSignature,
  type CommentRule,
} from "../facebook-channel/logic";
export {
  REPLY_WINDOW_MS,
  isWithinPrivateReplyWindow,
  isWithinReplyWindow,
} from "../facebook-channel/window";

import { parseMetaAttachments, type ChannelAttachment } from "../attachments/logic";

export interface InboundIgMessage {
  kind: "message";
  igAccountId: string;
  igsid: string;
  text: string | null;
  messageId: string | null;
  timestampMs: number | null;
  isEcho: boolean;
  /** 'dm' | 'story_reply' | 'story_mention' */
  source: "dm" | "story_reply" | "story_mention";
  storyId: string | null;
  // [CUSTOM EDIT] Attachments: inbound image/file list.
  attachments: ChannelAttachment[];
}

export interface InboundIgComment {
  kind: "comment";
  igAccountId: string;
  mediaId: string;
  commentId: string;
  commenterId: string;
  commenterUsername: string | null;
  text: string;
  /** Parent comment id when this is a reply to a comment. */
  parentId: string | null;
}

export interface InboundIgMention {
  kind: "mention";
  igAccountId: string;
  mediaId: string | null;
  commentId: string | null;
}

export type InstagramEvent =
  | InboundIgMessage
  | InboundIgComment
  | InboundIgMention;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Parse a Meta webhook payload (`object: "instagram"`).
 * - DMs + story replies/mentions: entry[].messaging[]
 *   (message.reply_to.story = story reply; an attachment of
 *   type story_mention = someone mentioned us in their story).
 * - Comments on posts/Reels: entry[].changes[] field "comments",
 *   value { id, text, from { id, username }, media { id },
 *   parent_id? }.
 * - Mentions in other people's media/comments: changes[] field
 *   "mentions", value { media_id, comment_id? } — recorded as a
 *   mention event; no DM is sent for these (Meta gives no
 *   private-reply path for mentions).
 * The account's own comments/echoes never trigger automation.
 */
export function parseInstagramEvents(payload: unknown): InstagramEvent[] {
  const root = asRecord(payload);
  if (!root || root.object !== "instagram") return [];
  const entries = Array.isArray(root.entry) ? root.entry : [];
  const events: InstagramEvent[] = [];

  for (const rawEntry of entries) {
    const entry = asRecord(rawEntry);
    if (!entry) continue;
    const igAccountId = asString(entry.id) ?? "";

    const messaging = Array.isArray(entry.messaging) ? entry.messaging : [];
    for (const rawMsg of messaging) {
      const msg = asRecord(rawMsg);
      if (!msg) continue;
      const sender = asRecord(msg.sender);
      const message = asRecord(msg.message);
      const igsid = asString(sender?.id);
      if (!igsid || !message) continue;

      let source: InboundIgMessage["source"] = "dm";
      let storyId: string | null = null;
      const replyTo = asRecord(message.reply_to);
      const story = asRecord(replyTo?.story);
      if (story) {
        source = "story_reply";
        storyId = asString(story.id);
      } else if (Array.isArray(message.attachments)) {
        for (const rawAtt of message.attachments) {
          const att = asRecord(rawAtt);
          if (att?.type === "story_mention") {
            source = "story_mention";
            storyId = asString(asRecord(att.payload)?.url);
          }
        }
      }
      events.push({
        kind: "message",
        igAccountId,
        igsid,
        text: asString(message.text),
        messageId: asString(message.mid),
        timestampMs:
          typeof msg.timestamp === "number" ? msg.timestamp : null,
        isEcho: message.is_echo === true || igsid === igAccountId,
        source,
        storyId,
        attachments: parseMetaAttachments(message),
      });
    }

    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    for (const rawChange of changes) {
      const change = asRecord(rawChange);
      if (!change) continue;
      const value = asRecord(change.value);
      if (!value) continue;

      if (change.field === "comments") {
        const from = asRecord(value.from);
        const media = asRecord(value.media);
        const commentId = asString(value.id);
        const mediaId = asString(media?.id);
        const commenterId = asString(from?.id);
        const text = asString(value.text);
        if (!commentId || !mediaId || !commenterId || !text) continue;
        if (commenterId === igAccountId) continue; // own comment
        events.push({
          kind: "comment",
          igAccountId,
          mediaId,
          commentId,
          commenterId,
          commenterUsername: asString(from?.username),
          text,
          parentId: asString(value.parent_id),
        });
      } else if (change.field === "mentions") {
        events.push({
          kind: "mention",
          igAccountId,
          mediaId: asString(value.media_id),
          commentId: asString(value.comment_id),
        });
      }
    }
  }
  return events;
}
