// [CUSTOM — Angkon's fork] Phase 2 #2: Instagram channel.
// Meta Graph API sends (server-only). The token is the long-lived
// Page access token of the Facebook Page linked to the IG
// professional account (same token family as the Facebook
// channel), decrypted by the caller and sent in the
// Authorization header, never in a URL we log.

const GRAPH_VERSION = "v21.0";

export interface GraphResult {
  ok: boolean;
  messageId: string | null;
  error: string | null;
}

async function graphPost(
  path: string,
  token: string,
  body: Record<string, unknown>,
): Promise<GraphResult> {
  try {
    const res = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${path}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      },
    );
    const data = (await res.json().catch(() => ({}))) as {
      message_id?: string;
      id?: string;
      error?: { message?: string };
    };
    if (!res.ok) {
      return {
        ok: false,
        messageId: null,
        error: data.error?.message ?? `Graph API ${res.status}`,
      };
    }
    return { ok: true, messageId: data.message_id ?? data.id ?? null, error: null };
  } catch (err) {
    return {
      ok: false,
      messageId: null,
      error: err instanceof Error ? err.message : "network error",
    };
  }
}

/** Instagram DM reply to an IGSID (24h window enforced by caller). */
export function sendInstagramText(
  token: string,
  igsid: string,
  text: string,
): Promise<GraphResult> {
  return graphPost("me/messages", token, {
    recipient: { id: igsid },
    message: { text },
  });
}

/** Comment-to-DM private reply (one per comment, 7-day window). */
export function sendIgPrivateReply(
  token: string,
  commentId: string,
  text: string,
): Promise<GraphResult> {
  return graphPost("me/messages", token, {
    recipient: { comment_id: commentId },
    message: { text },
  });
}

/** Public reply under the IG comment itself (/{comment-id}/replies). */
export function sendIgPublicCommentReply(
  token: string,
  commentId: string,
  text: string,
): Promise<GraphResult> {
  return graphPost(`${encodeURIComponent(commentId)}/replies`, token, {
    message: text,
  });
}

/** [CUSTOM EDIT] Attachments: send image/video/audio/file by URL. */
export function sendInstagramAttachment(
  token: string,
  recipientId: string,
  type: "image" | "video" | "audio" | "file",
  url: string,
): Promise<GraphResult> {
  return graphPost("me/messages", token, {
    recipient: { id: recipientId },
    messaging_type: "RESPONSE",
    message: {
      attachment: { type, payload: { url, is_reusable: true } },
    },
  });
}
