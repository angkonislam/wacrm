// [CUSTOM — Angkon's fork] Meta sender profile (FB + IG).
// Pure parsing/routing helpers — unit-tested, no I/O.

export type MetaChannel = "facebook" | "instagram";

export interface MetaProfile {
  name: string | null;
  username: string | null;
  avatarUrl: string | null;
}

function clean(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * Parse a Graph profile response.
 * FB: { first_name, last_name, profile_pic }
 * IG: { name, username, profile_pic }
 * Error payloads / empty objects -> all-null (fail-soft).
 */
export function parseMetaProfile(
  channel: MetaChannel,
  data: unknown,
): MetaProfile {
  const rec =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  if (rec.error) return { name: null, username: null, avatarUrl: null };
  const username = clean(rec.username);
  const name =
    channel === "facebook"
      ? [clean(rec.first_name), clean(rec.last_name)]
          .filter(Boolean)
          .join(" ") || clean(rec.name)
      : clean(rec.name) ?? (username ? `@${username}` : null);
  return { name, username, avatarUrl: clean(rec.profile_pic) };
}

/** Graph fields to request per channel. */
export function profileFields(channel: MetaChannel): string {
  return channel === "facebook"
    ? "first_name,last_name,profile_pic"
    : "name,username,profile_pic";
}

export type ReplyRoute =
  | { kind: "dm" }
  | { kind: "comment_private_reply"; commentId: string }
  | { kind: "blocked"; reason: string };

/**
 * Where an agent reply in a thread must go. Comment threads
 * live in a different ID namespace: Meta only accepts a
 * private reply keyed by comment_id (text only, one per
 * comment, 7 days) — recipient.id sends are rejected.
 */
export function replyRoute(input: {
  sourceKind: string | null | undefined;
  latestCommentId: string | null | undefined;
  hasAttachments: boolean;
}): ReplyRoute {
  if (input.sourceKind !== "comment") return { kind: "dm" };
  if (!input.latestCommentId) {
    return {
      kind: "blocked",
      reason:
        "Comment thread has no comment to reply to — wait for the customer to DM, then reply in the DM thread.",
    };
  }
  if (input.hasAttachments) {
    return {
      kind: "blocked",
      reason:
        "Attachments cannot be sent to a comment thread. Send text here (private reply), or ask the customer to DM for files/voice.",
    };
  }
  return { kind: "comment_private_reply", commentId: input.latestCommentId };
}

/** Private-reply window: 7 days from the comment (Meta rule). */
export function isWithinPrivateReplyWindow(
  commentCreatedAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!commentCreatedAt) return false;
  const t = new Date(commentCreatedAt).getTime();
  if (!Number.isFinite(t)) return false;
  return now.getTime() - t <= 7 * 24 * 60 * 60 * 1000;
}

/** Human-readable Meta error, keeping code/subcode for diagnosis. */
export function formatGraphError(error: unknown, status?: number): string {
  const rec =
    error && typeof error === "object"
      ? (error as Record<string, unknown>)
      : null;
  const message = clean(rec?.message);
  if (!message) return status ? `Graph API ${status}` : "Graph API error";
  const code = typeof rec?.code === "number" ? rec.code : null;
  const sub =
    typeof rec?.error_subcode === "number" ? rec.error_subcode : null;
  const tag = code ? `(#${code}${sub ? `/${sub}` : ""}) ` : "";
  return `${tag}${message}`;
}
