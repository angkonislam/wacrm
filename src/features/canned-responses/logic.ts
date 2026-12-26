// [CUSTOM — Angkon's fork]
// Canned Responses (Chatwoot-gap #1): shortcut saved replies.
// Extends upstream quick_replies (text kind) instead of a duplicate
// table — see README.md.

export interface CannedResponse {
  id: string;
  title: string;
  shortcut: string | null;
  content_text: string | null;
  usage_count?: number | null;
}

/** Normalize a shortcut: strip leading "/", trim, lowercase, no spaces. */
export function normalizeShortcut(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^\/+/, "").toLowerCase();
  if (!cleaned) return null;
  if (/\s/.test(cleaned) || cleaned.length > 40) return null;
  return cleaned;
}

export function isValidShortcut(raw: unknown): boolean {
  if (raw == null || raw === "") return true; // optional
  return normalizeShortcut(raw) !== null;
}

/**
 * Slash-picker trigger: the whole composer value is "/query" with no
 * space/newline yet. Returns the query ("" right after "/") or null.
 */
export function slashQuery(value: string): string | null {
  if (!value.startsWith("/")) return null;
  const rest = value.slice(1);
  if (/[\s]/.test(rest)) return null;
  return rest.toLowerCase();
}

/** Filter by query against shortcut, title and body; most-used first. */
export function filterCanned<T extends CannedResponse>(
  items: T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  const matched = q
    ? items.filter(
        (i) =>
          (i.shortcut ?? "").toLowerCase().includes(q) ||
          i.title.toLowerCase().includes(q) ||
          (i.content_text ?? "").toLowerCase().includes(q),
      )
    : [...items];
  return matched.sort(
    (a, b) => (b.usage_count ?? 0) - (a.usage_count ?? 0),
  );
}

export const SEED_CANNED: Array<{
  shortcut: string;
  title: string;
  content_text: string;
}> = [
  {
    shortcut: "দাম",
    title: "দাম (Bangla)",
    content_text:
      "আসসালামু আলাইকুম! দাম জানতে কোন product-টা নিতে চান বলুন, আমি দাম + delivery charge জানিয়ে দিচ্ছি। COD available।",
  },
  {
    shortcut: "price",
    title: "Price (English)",
    content_text:
      "Hello! Please tell me which product you want and I will confirm the price + delivery charge. Cash on Delivery is available.",
  },
  {
    shortcut: "delivery",
    title: "Delivery time",
    content_text:
      "Delivery usually takes 2–3 working days. We will share the courier tracking number after shipping.",
  },
  {
    shortcut: "ডেলিভারি",
    title: "ডেলিভারি (Bangla)",
    content_text:
      "সাধারণত ২–৩ কর্মদিবসে delivery হয়। পাঠানোর পর courier tracking number জানিয়ে দেবো।",
  },
  {
    shortcut: "cod",
    title: "COD",
    content_text:
      "Yes, Cash on Delivery (COD) is available — pay when you receive the product. Please share your name, address and phone number to order.",
  },
  {
    shortcut: "order",
    title: "Order details",
    content_text:
      "Order করতে আপনার নাম, পুরো ঠিকানা আর phone number দিন। আমরা confirm করে পাঠিয়ে দেবো, টাকা product হাতে পেয়ে দিলেই হবে।",
  },
];
