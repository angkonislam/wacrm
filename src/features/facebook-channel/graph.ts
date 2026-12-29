// [CUSTOM — Angkon's fork] Phase 2 #1: Facebook channel.
// Meta Graph API sends (server-only). Page access token comes
// from channel_integrations (decrypted by the caller); it is
// sent in the Authorization header, never in a URL we log.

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
      error?: { message?: string; code?: number; error_subcode?: number };
    };
    if (!res.ok) {
      return {
        ok: false,
        messageId: null,
        // [CUSTOM EDIT] Keep Meta code/subcode — the UI now
        // shows this instead of a bare "failed".
        error: data.error?.message
          ? `${data.error.code ? `(#${data.error.code}${data.error.error_subcode ? `/${data.error.error_subcode}` : ""}) ` : ""}${data.error.message}`
          : `Graph API ${res.status}`,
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

/** Messenger reply to a PSID (24h window enforced by caller). */
export function sendMessengerText(
  token: string,
  psid: string,
  text: string,
): Promise<GraphResult> {
  return graphPost("me/messages", token, {
    recipient: { id: psid },
    messaging_type: "RESPONSE",
    message: { text },
  });
}

/** Comment-to-DM private reply (one per comment, 7-day window). */
export function sendPrivateReply(
  token: string,
  commentId: string,
  text: string,
): Promise<GraphResult> {
  return graphPost("me/messages", token, {
    recipient: { comment_id: commentId },
    message: { text },
  });
}

/** Public reply under the comment itself. */
export function sendPublicCommentReply(
  token: string,
  commentId: string,
  text: string,
): Promise<GraphResult> {
  return graphPost(`${encodeURIComponent(commentId)}/comments`, token, {
    message: text,
  });
}

/** [CUSTOM EDIT] Attachments: send image/video/audio/file by URL. */
export function sendMessengerAttachment(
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
