// [CUSTOM — Angkon's fork] Courier Tracking (roadmap feature #3).
// Pure logic: courier presets (Malaysia + Bangladesh COD), tracking
// URL building, in-transit / overdue math, copy-ready customer
// message, missing-column detection. No I/O, no courier API keys —
// unit-tested in logic.test.ts. Schema: migration 077.

export interface CourierPreset {
  /** Stable id used in the UI select. */
  id: string;
  /** Display name stored in orders.courier_name. */
  name: string;
  country: "MY" | "BD";
  /**
   * Deep-link template with `{tracking}` placeholder, ONLY where
   * the pattern is publicly known/stable. Null = no reliable
   * deep link (e.g. Steadfast SMS links use an opaque token, RedX
   * has no documented public tracking page) — the tracking URL
   * field then stays manual/editable instead of guessing a link
   * that would send customers to a broken page.
   */
  urlTemplate: string | null;
  /** Official tracking page (customer pastes the number there). */
  trackingPage: string | null;
}

export const COURIER_PRESETS: CourierPreset[] = [
  // Malaysia
  {
    id: "jt-express-my",
    name: "J&T Express",
    country: "MY",
    urlTemplate: null, // jtexpress.my/tracking needs waybill + phone digits; no stable deep link
    trackingPage: "https://jtexpress.my/tracking",
  },
  {
    id: "pos-laju",
    name: "Pos Laju",
    country: "MY",
    urlTemplate: null,
    trackingPage: "https://tracking.pos.com.my/tracking",
  },
  {
    id: "ninja-van-my",
    name: "Ninja Van",
    country: "MY",
    urlTemplate: "https://www.ninjavan.co/en-my/tracking?id={tracking}",
    trackingPage: "https://www.ninjavan.co/en-my/tracking",
  },
  {
    id: "dhl-ecommerce-my",
    name: "DHL eCommerce",
    country: "MY",
    urlTemplate: "https://ecommerceportal.dhl.com/track/?ref={tracking}",
    trackingPage: "https://ecommerceportal.dhl.com/track/",
  },
  {
    id: "city-link",
    name: "City-Link",
    country: "MY",
    urlTemplate: null,
    trackingPage: "https://www.citylinkexpress.com/track-your-shipment/",
  },
  {
    id: "gdex",
    name: "GDex",
    country: "MY",
    urlTemplate: null,
    trackingPage: "https://www.gdexpress.com/tracking",
  },
  // Bangladesh
  {
    id: "pathao",
    name: "Pathao",
    country: "BD",
    // Public tracking link; Pathao may also ask for the phone number.
    urlTemplate: "https://merchant.pathao.com/tracking?consignment_id={tracking}",
    trackingPage: "https://merchant.pathao.com/tracking",
  },
  {
    id: "steadfast",
    name: "Steadfast",
    country: "BD",
    urlTemplate: null, // SMS links are steadfast.com.bd/tl/<opaque token>, not derivable from the code
    trackingPage: "https://steadfast.com.bd/tracking",
  },
  {
    id: "redx",
    name: "RedX",
    country: "BD",
    urlTemplate: null, // no documented public tracking page
    trackingPage: null,
  },
  {
    id: "ecourier",
    name: "eCourier",
    country: "BD",
    urlTemplate: null,
    trackingPage: "https://ecourier.com.bd/tracking",
  },
  {
    id: "sundarban",
    name: "Sundarban",
    country: "BD",
    urlTemplate: null,
    trackingPage: null,
  },
];

export function findPreset(courier: string | null | undefined): CourierPreset | null {
  if (!courier) return null;
  const q = courier.trim().toLowerCase();
  return (
    COURIER_PRESETS.find(
      (p) => p.id === q || p.name.toLowerCase() === q,
    ) ?? null
  );
}

/**
 * Customer-facing tracking URL for a courier + tracking number.
 * Accepts a preset id or display name. Returns null for unknown
 * couriers, presets without a stable deep-link pattern, or an
 * empty tracking number — the UI then leaves the URL manual.
 */
export function buildTrackingUrl(
  courier: string | null | undefined,
  trackingNumber: string | null | undefined,
): string | null {
  const preset = findPreset(courier);
  const tracking = (trackingNumber ?? "").trim();
  if (!preset || !preset.urlTemplate || !tracking) return null;
  return preset.urlTemplate.replace("{tracking}", encodeURIComponent(tracking));
}

export interface CourierOrderLike {
  status: string;
  shipped_at?: string | null;
  delivered_at?: string | null;
}

/** Shipped and not yet delivered. */
export function isInTransit(order: CourierOrderLike): boolean {
  return order.status === "shipped" && !order.delivered_at;
}

/** Whole days since shipped_at (floor), or null when unknown/invalid. */
export function daysInTransit(
  shippedAt: string | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!shippedAt) return null;
  const shipped = new Date(shippedAt).getTime();
  if (Number.isNaN(shipped)) return null;
  const diff = now.getTime() - shipped;
  if (diff < 0) return 0;
  return Math.floor(diff / 86_400_000);
}

export const OVERDUE_DAYS = 5;

/** In transit for more than OVERDUE_DAYS days — chase the courier. */
export function isOverdue(order: CourierOrderLike, now: Date = new Date()): boolean {
  if (!isInTransit(order)) return false;
  const days = daysInTransit(order.shipped_at, now);
  return days !== null && days > OVERDUE_DAYS;
}

export interface TrackingMessageInput {
  orderNumber: string;
  courier?: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  customerName?: string | null;
}

/**
 * Copy-ready message for the customer (paste into WhatsApp/chat
 * manually — this feature never sends anything itself).
 */
export function trackingMessage(input: TrackingMessageInput): string {
  const lines: string[] = [];
  const name = input.customerName?.trim();
  lines.push(name ? `Hello ${name},` : "Hello,");
  lines.push(`Your order ${input.orderNumber} has been shipped.`);
  if (input.courier?.trim()) lines.push(`Courier: ${input.courier.trim()}`);
  if (input.trackingNumber?.trim()) {
    lines.push(`Tracking number: ${input.trackingNumber.trim()}`);
  }
  if (input.trackingUrl?.trim()) {
    lines.push(`Track your parcel: ${input.trackingUrl.trim()}`);
  }
  lines.push("Please keep your phone nearby for the delivery rider. Thank you!");
  return lines.join("\n");
}

const COURIER_COLUMNS = [
  "courier_name",
  "tracking_number",
  "tracking_url",
  "shipped_at",
  "delivered_at",
];

/**
 * True when a Supabase/PostgREST error means migration 077 has not
 * applied yet (PR preview / deploy window shares the live DB).
 * The orders page must keep working: status changes retry without
 * the courier fields and the courier section shows an
 * "activates after merge" note instead of crashing.
 */
export function isMissingCourierColumn(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  const msg = (e.message ?? "").toLowerCase();
  const mentionsColumn = COURIER_COLUMNS.some((c) => msg.includes(c));
  if (!mentionsColumn) return false;
  return (
    e.code === "42703" || // postgres undefined_column
    e.code === "PGRST204" || // PostgREST: column not in schema cache
    msg.includes("does not exist") ||
    msg.includes("schema cache") ||
    msg.includes("could not find")
  );
}
