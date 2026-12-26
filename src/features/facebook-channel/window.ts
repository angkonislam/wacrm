// [CUSTOM — Angkon's fork] Phase 2 #1: Facebook channel.
// Reply-window rules split out of logic.ts so client components
// can import them without pulling node:crypto into the browser.

export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Messenger policy: free-form replies only within 24h of the
 *  customer's last message. */
export function isWithinReplyWindow(
  lastCustomerMessageAt: string | null,
  now: Date = new Date(),
): boolean {
  if (!lastCustomerMessageAt) return false;
  const last = new Date(lastCustomerMessageAt).getTime();
  if (Number.isNaN(last)) return false;
  return now.getTime() - last <= REPLY_WINDOW_MS;
}

/** Comment-to-DM private reply: one per comment, within 7 days. */
export function isWithinPrivateReplyWindow(
  commentCreatedAtSec: number | null,
  now: Date = new Date(),
): boolean {
  if (!commentCreatedAtSec) return true; // unknown age: let Meta decide
  return now.getTime() - commentCreatedAtSec * 1000 <= 7 * REPLY_WINDOW_MS;
}

