// [CUSTOM — Angkon's fork] Phase 2 #3: Website live chat.
// Pure logic: site-key generation, widget config parsing,
// CORS origin allowlist, spam guard, phone normalization.
// No DB, no network — unit-tested in logic.test.ts.
//
// The widget is fully self-built (no Meta/TikTok approval):
// one <script> line on the shop site talks to the public
// /api/website/widget/<siteKey> API. The site key is PUBLIC
// (it sits in page HTML) — the locks are the per-site domain
// allowlist, rate limits and the spam guard below, not secrecy.

import { randomBytes } from "node:crypto";

export {
  isMissingChannelTable,
  matchCommentRule,
  type CommentRule,
} from "../facebook-channel/logic";

export interface WebsiteWidgetConfig {
  /** Chat window heading, e.g. "Miya'R Dokan". */
  title: string;
  /** First bot message when a visitor opens the chat. */
  greeting: string;
  /** Brand color (hex) for button + header. */
  color: string;
  /** Hostnames allowed to embed the widget. Empty = any. */
  allowedDomains: string[];
  /** Ask name + phone before chatting (phone -> CRM contact). */
  requireContact: boolean;
}

export const DEFAULT_WIDGET_CONFIG: WebsiteWidgetConfig = {
  title: "Miya'R Dokan",
  greeting:
    "আসসালামু আলাইকুম! 👋 কিভাবে সাহায্য করতে পারি? দাম, delivery বা COD নিয়ে প্রশ্ন করুন।",
  color: "#14532d",
  allowedDomains: [],
  requireContact: true,
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Parse/normalize the JSONB config column; never throws. */
export function parseWidgetConfig(raw: unknown): WebsiteWidgetConfig {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const str = (v: unknown, fallback: string, max: number) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, max) : fallback;
  return {
    title: str(obj.title, DEFAULT_WIDGET_CONFIG.title, 60),
    greeting: str(obj.greeting, DEFAULT_WIDGET_CONFIG.greeting, 500),
    color:
      typeof obj.color === "string" && HEX_COLOR.test(obj.color.trim())
        ? obj.color.trim().toLowerCase()
        : DEFAULT_WIDGET_CONFIG.color,
    allowedDomains: normalizeDomains(obj.allowedDomains),
    requireContact: obj.requireContact !== false,
  };
}

/** "https://www.MiyaRDokan.com/x" -> "miyardokan.com" (www dropped). */
export function normalizeDomain(input: string): string | null {
  let host = input.trim().toLowerCase();
  if (!host) return null;
  host = host.replace(/^https?:\/\//, "").split(/[/?#]/)[0];
  host = host.split("@").pop() ?? host;
  host = host.split(":")[0];
  if (host.startsWith("www.")) host = host.slice(4);
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) {
    return null;
  }
  return host;
}

export function normalizeDomains(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const domain = normalizeDomain(item);
    if (domain && !out.includes(domain)) out.push(domain);
  }
  return out.slice(0, 20);
}

/**
 * CORS/origin gate. Empty allowlist = widget works anywhere
 * (Settings warns to set domains). A listed domain also covers
 * its subdomains (shop.miyardokan.com under miyardokan.com).
 * Missing Origin (non-browser caller) is rejected when an
 * allowlist exists.
 */
export function isOriginAllowed(
  origin: string | null,
  allowedDomains: string[],
): boolean {
  if (allowedDomains.length === 0) return true;
  if (!origin) return false;
  const host = normalizeDomain(origin);
  if (!host) return false;
  return allowedDomains.some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

/** Public embed key, e.g. wsk_ + 32 hex chars. */
export function generateSiteKey(): string {
  return `wsk_${randomBytes(16).toString("hex")}`;
}

export function isValidSiteKey(key: string): boolean {
  return /^wsk_[0-9a-f]{32}$/.test(key);
}

/** Visitor ids are client-generated UUIDs (localStorage). */
export function isValidVisitorId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    id,
  );
}

/**
 * Digits-only phone for contact dedupe. Keeps a leading
 * country code when present; local 01… numbers stay as typed
 * digits so the same customer dedupes against Woo/WhatsApp
 * contacts only when formats match — never invent a country.
 */
export function normalizePhone(raw: string): string {
  return raw.replace(/\D/g, "").replace(/^00/, "");
}

export function isPlausiblePhone(raw: string): boolean {
  const digits = normalizePhone(raw);
  return digits.length >= 9 && digits.length <= 15;
}

export interface SpamVerdict {
  ok: boolean;
  reason: "empty" | "too_long" | "too_many_links" | "honeypot" | null;
}

export const MAX_MESSAGE_LENGTH = 2000;

/**
 * Cheap spam guard for the public endpoint (rate limiting is
 * separate, per IP + site key). Honeypot = hidden form field
 * only bots fill.
 */
export function checkSpam(text: string, honeypot?: string): SpamVerdict {
  if (honeypot && honeypot.trim()) return { ok: false, reason: "honeypot" };
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, reason: "empty" };
  if (trimmed.length > MAX_MESSAGE_LENGTH) {
    return { ok: false, reason: "too_long" };
  }
  const links = trimmed.match(/https?:\/\/|www\./gi)?.length ?? 0;
  if (links > 3) return { ok: false, reason: "too_many_links" };
  return { ok: true, reason: null };
}

/** Only http(s) page URLs are stored as conversation context. */
export function sanitizePageUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString().slice(0, 1000);
  } catch {
    return null;
  }
}
