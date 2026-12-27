// [CUSTOM — Angkon's fork]
// PWA + push notifications (Chatwoot-gap #6): pure logic shared by
// the client panel, the API routes and the server sender. No I/O
// here — everything is unit-tested in logic.test.ts.

export type PushEventType = "message" | "order" | "assigned" | "test";

export interface PushPrefs {
  notify_messages: boolean;
  notify_orders: boolean;
  notify_assigned: boolean;
}

export const DEFAULT_PUSH_PREFS: PushPrefs = {
  notify_messages: true,
  notify_orders: true,
  notify_assigned: true,
};

/** Does this user's toggle allow this event? Test always sends. */
export function prefAllows(prefs: Partial<PushPrefs> | null, event: PushEventType): boolean {
  if (event === "test") return true;
  const p = { ...DEFAULT_PUSH_PREFS, ...(prefs ?? {}) };
  if (event === "message") return p.notify_messages;
  if (event === "order") return p.notify_orders;
  return p.notify_assigned;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  expirationTime?: number | null;
}

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

/** Decoded byte length of a base64url string, or -1 if malformed. */
export function base64UrlByteLength(value: string): number {
  if (!B64URL.test(value)) return -1;
  const clean = value.replace(/=+$/, "");
  if (clean.length % 4 === 1) return -1;
  const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
  try {
    // atob exists in browsers and Node >= 16.
    return atob(padded.replace(/-/g, "+").replace(/_/g, "/")).length;
  } catch {
    return -1;
  }
}

/**
 * Validate a PushSubscription JSON coming from the browser.
 * p256dh is an uncompressed P-256 point (65 bytes, 0x04 prefix —
 * length checked here, prefix checked server-side in webpush.ts),
 * auth is a 16-byte secret. Endpoint must be https (push services
 * always are); length capped so the DB row stays sane.
 */
export function validateSubscription(input: unknown): PushSubscriptionInput | null {
  if (!input || typeof input !== "object") return null;
  const sub = input as Record<string, unknown>;
  const endpoint = sub.endpoint;
  if (typeof endpoint !== "string" || endpoint.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const keys = sub.keys as Record<string, unknown> | undefined;
  if (!keys || typeof keys !== "object") return null;
  const p256dh = keys.p256dh;
  const auth = keys.auth;
  if (typeof p256dh !== "string" || typeof auth !== "string") return null;
  if (base64UrlByteLength(p256dh) !== 65) return null;
  if (base64UrlByteLength(auth) !== 16) return null;
  const expirationTime =
    typeof sub.expirationTime === "number" ? sub.expirationTime : null;
  return { endpoint, keys: { p256dh, auth }, expirationTime };
}

/** Validate a prefs patch from Settings; unknown keys dropped. */
export function validatePrefsPatch(input: unknown): Partial<PushPrefs> | null {
  if (!input || typeof input !== "object") return null;
  const src = input as Record<string, unknown>;
  const out: Partial<PushPrefs> = {};
  for (const key of ["notify_messages", "notify_orders", "notify_assigned"] as const) {
    if (key in src) {
      if (typeof src[key] !== "boolean") return null;
      out[key] = src[key] as boolean;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  event: PushEventType;
}

/** Only same-origin relative paths may ride in a notification. */
export function safeNotificationUrl(url: string | undefined | null): string {
  if (!url || typeof url !== "string") return "/dashboard";
  if (!url.startsWith("/") || url.startsWith("//") || url.includes("\\")) {
    return "/dashboard";
  }
  return url.slice(0, 512);
}

const CHANNEL_LABELS: Record<string, string> = {
  whatsapp: "WhatsApp",
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  website: "Website",
  email: "Email",
};

export function channelLabel(channel: string): string {
  return CHANNEL_LABELS[channel] ?? "CRM";
}

/**
 * Build the notification payload. Body is truncated hard: push
 * payloads are capped (~4 KB encrypted) and a lock-screen preview
 * should never carry a whole customer message anyway.
 */
export function buildPushPayload(input: {
  event: PushEventType;
  channel?: string;
  senderName?: string | null;
  preview?: string | null;
  orderNumber?: string | number | null;
  url?: string | null;
  tag?: string | null;
}): PushPayload {
  const preview = (input.preview ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  let title: string;
  let body: string;
  if (input.event === "message") {
    const who = input.senderName?.trim() || "Customer";
    title = `${channelLabel(input.channel ?? "whatsapp")} — ${who}`;
    body = preview || "New message";
  } else if (input.event === "order") {
    title = input.orderNumber ? `New order #${input.orderNumber}` : "New order";
    body = preview || "A new order just came in";
  } else if (input.event === "assigned") {
    title = "Conversation assigned to you";
    body = preview || "A teammate assigned you a conversation";
  } else {
    title = "Miya'R Dokan CRM";
    body = preview || "Push notifications are working";
  }
  return {
    title: title.slice(0, 100),
    body,
    url: safeNotificationUrl(input.url),
    tag: (input.tag ?? `wacrm-${input.event}`).slice(0, 100),
    event: input.event,
  };
}

/** iOS Safari has no beforeinstallprompt; it needs manual steps. */
export function isIosUserAgent(ua: string): boolean {
  return /iphone|ipad|ipod/i.test(ua) ||
    (/macintosh/i.test(ua) && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1);
}

export function isStandaloneDisplay(
  matchMediaStandalone: boolean,
  navigatorStandalone: boolean | undefined,
): boolean {
  return matchMediaStandalone || navigatorStandalone === true;
}

/** VAPID public key must decode to a 65-byte uncompressed point. */
export function isValidVapidPublicKey(key: string | undefined | null): boolean {
  if (!key) return false;
  return base64UrlByteLength(key.trim()) === 65;
}
