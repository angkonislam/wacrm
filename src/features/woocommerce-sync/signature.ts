// [CUSTOM — Angkon's fork] WooCommerce Sync (roadmap #2).
// Server-only: WooCommerce webhook signature verification.
// WooCommerce signs the RAW request body with HMAC-SHA256 using
// the webhook secret and sends base64 in x-wc-webhook-signature.
// Verification must run on the exact bytes received — never on
// re-serialized JSON.

import crypto from "crypto";

export function wooSignature(rawBody: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("base64");
}

export function verifyWooSignature(
  rawBody: string,
  secret: string,
  presented: string | null,
): boolean {
  if (!secret || !presented) return false;
  const expected = Buffer.from(wooSignature(rawBody, secret), "utf8");
  const actual = Buffer.from(presented.trim(), "utf8");
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

/** Generate a fresh webhook secret (shown to the admin once). */
export function generateWooSecret(): string {
  return `wcs_${crypto.randomBytes(32).toString("hex")}`;
}
