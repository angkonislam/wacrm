// [CUSTOM — Angkon's fork] Phase 2 #4: TikTok channel.
// TikTok Business Messaging API sends (server-only). Endpoint
// and limits checked against business-api.tiktok.com docs
// (2026-12-26): POST /open_api/v1.3/business/message/send/
// with Access-Token header, business_id = the account's
// open_id, recipient_type CONVERSATION + recipient =
// conversation_id from the webhook. The customer must have
// messaged first; 48h window + count caps enforced by TikTok
// (CRM also blocks replies outside 48h — see window.ts).

const SEND_URL =
  "https://business-api.tiktok.com/open_api/v1.3/business/message/send/";

export interface TikTokSendResult {
  ok: boolean;
  messageId: string | null;
  error: string | null;
}

/** Send a text DM into an existing TikTok conversation. */
export async function sendTikTokText(
  accessToken: string,
  businessId: string,
  conversationId: string,
  text: string,
): Promise<TikTokSendResult> {
  try {
    const res = await fetch(SEND_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Access-Token": accessToken,
      },
      body: JSON.stringify({
        business_id: businessId,
        recipient_type: "CONVERSATION",
        recipient: conversationId,
        message_type: "TEXT",
        text: { body: text.slice(0, 6000) },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      code?: number;
      message?: string;
      data?: { message_id?: string };
    };
    if (!res.ok || (typeof data.code === "number" && data.code !== 0)) {
      return {
        ok: false,
        messageId: null,
        error: data.message ?? `TikTok API ${res.status}`,
      };
    }
    return { ok: true, messageId: data.data?.message_id ?? null, error: null };
  } catch (err) {
    return {
      ok: false,
      messageId: null,
      error: err instanceof Error ? err.message : "network error",
    };
  }
}

/** [CUSTOM EDIT] Attachments: best-effort image send. TikTok
 * Business Messaging media support varies by region/approval;
 * caller falls back to a signed-link text message on failure. */
export async function sendTikTokImage(
  accessToken: string,
  businessId: string,
  conversationId: string,
  imageUrl: string,
): Promise<TikTokSendResult> {
  try {
    const res = await fetch(SEND_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Access-Token": accessToken,
      },
      body: JSON.stringify({
        business_id: businessId,
        recipient_type: "CONVERSATION",
        recipient: conversationId,
        message_type: "IMAGE",
        image: { image_url: imageUrl },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      code?: number;
      message?: string;
      data?: { message_id?: string };
    };
    if (!res.ok || (typeof data.code === "number" && data.code !== 0)) {
      return {
        ok: false,
        messageId: null,
        error: data.message ?? `TikTok API ${res.status}`,
      };
    }
    return { ok: true, messageId: data.data?.message_id ?? null, error: null };
  } catch (err) {
    return {
      ok: false,
      messageId: null,
      error: err instanceof Error ? err.message : "network error",
    };
  }
}
