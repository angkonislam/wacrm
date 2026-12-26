// [CUSTOM — Angkon's fork] Phase 2 #4: TikTok channel.
// Reply-window rule split out of logic.ts so client components
// can import it without pulling node:crypto into the browser.

export const TIKTOK_REPLY_WINDOW_MS = 48 * 60 * 60 * 1000;

/**
 * TikTok Business Messaging policy: the customer must message
 * first; replies are allowed within 48h of their last message
 * (message-count caps inside the window are enforced by TikTok
 * itself — see README). Outside 48h we block the reply in the
 * CRM instead of letting TikTok reject it.
 */
export function isWithinReplyWindow(
  lastCustomerMessageAt: string | null,
  now: Date = new Date(),
): boolean {
  if (!lastCustomerMessageAt) return false;
  const last = new Date(lastCustomerMessageAt).getTime();
  if (Number.isNaN(last)) return false;
  return now.getTime() - last <= TIKTOK_REPLY_WINDOW_MS;
}
