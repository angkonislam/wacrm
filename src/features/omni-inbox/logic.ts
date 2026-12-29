// [CUSTOM — Angkon's fork] Omni Inbox: one list across every
// channel (WhatsApp + Facebook/Instagram/TikTok/Website/Email).
// Pure merge/sort/filter logic, unit-tested. No migration — reads
// existing conversations + channel_conversations tables.

export const OMNI_CHANNELS = [
  "whatsapp",
  "facebook",
  "instagram",
  "tiktok",
  "website",
  "email",
] as const;
export type OmniChannel = (typeof OMNI_CHANNELS)[number];

export interface OmniConversation {
  id: string;
  channel: OmniChannel;
  displayName: string;
  phone: string | null;
  email: string | null;
  pageUrl: string | null;
  subject: string | null;
  lastMessageText: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
}

/** Where clicking a row goes — existing channel panel, deep-linked. */
export function omniHref(c: Pick<OmniConversation, "id" | "channel">): string {
  const base =
    c.channel === "whatsapp"
      ? "/inbox"
      : c.channel === "facebook"
        ? "/facebook"
        : c.channel === "instagram"
          ? "/instagram"
          : c.channel === "tiktok"
            ? "/tiktok"
            : c.channel === "website"
              ? "/website"
              : "/email";
  return `${base}?c=${encodeURIComponent(c.id)}`;
}

/** Latest first; conversations without a message sink to the bottom. */
export function sortOmni(rows: OmniConversation[]): OmniConversation[] {
  return [...rows].sort((a, b) => {
    const ta = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
    const tb = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
    return tb - ta;
  });
}

export function filterOmni(
  rows: OmniConversation[],
  channel: OmniChannel | "all",
  query: string,
): OmniConversation[] {
  const q = query.trim().toLowerCase();
  return rows.filter((r) => {
    if (channel !== "all" && r.channel !== channel) return false;
    if (!q) return true;
    return [r.displayName, r.phone, r.email, r.lastMessageText, r.subject]
      .filter(Boolean)
      .some((v) => (v as string).toLowerCase().includes(q));
  });
}

export function omniUnreadTotal(rows: OmniConversation[]): number {
  return rows.reduce((sum, r) => sum + (r.unreadCount || 0), 0);
}
