// [CUSTOM — Angkon's fork] WooCommerce Sync (roadmap feature #2).
// Pure payload-mapping logic: WooCommerce order webhook JSON ->
// CRM order fields (migration 075 orders + 076 external identity).
// No I/O, no crypto — unit-tested in logic.test.ts. Signature
// verification lives in signature.ts (server-only), DB writes in
// sync.ts (server-only).

import {
  roundMoney,
  type OrderItemInput,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
} from "@/features/order-management/logic";
// [CUSTOM EDIT] Ad Attribution: UTM/click ids from order meta.
import {
  parseWooAttribution,
  type Attribution,
} from "@/features/ad-attribution/logic";

export const WOO_TOPICS = ["order.created", "order.updated"] as const;
// [CUSTOM EDIT] Product Catalog (roadmap #7): product.* topics are
// handled too — see isWooProductTopic in product-catalog/logic.ts.
export type WooTopic = (typeof WOO_TOPICS)[number];

export function isWooOrderTopic(topic: string | null): topic is WooTopic {
  return topic === "order.created" || topic === "order.updated";
}

/** WooCommerce sends a ping ({webhook_id}) when a webhook is saved. */
export function isWooPing(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const p = payload as Record<string, unknown>;
  return "webhook_id" in p && !("status" in p) && !("line_items" in p);
}

export interface MappedWooOrder {
  external_id: string;
  external_number: string;
  external_updated_at: string | null;
  status: OrderStatus;
  currency: string;
  subtotal: number;
  delivery_charge: number;
  discount: number;
  total: number;
  cod_amount: number;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  // [CUSTOM EDIT] Payment Status (roadmap #4): store paid date, used
  // as paid_at for the auto ledger entry on reconcile.
  paid_at: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  // [CUSTOM EDIT] Ad Attribution touch from order meta (or null).
  attribution: Attribution | null;
  customer_address: string | null;
  note: string | null;
  // [CUSTOM EDIT] Product Catalog (roadmap #7): Woo product id per
  // line, resolved to a catalog product_id during sync.
  items: (OrderItemInput & { external_product_id: string | null })[];
}

type Json = Record<string, unknown>;

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function obj(v: unknown): Json {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
}

/** WooCommerce status -> CRM order status (075 flow). */
export function mapWooStatus(wooStatus: string): OrderStatus {
  switch (wooStatus.toLowerCase()) {
    case "processing":
      return "confirmed";
    case "completed":
      return "delivered";
    case "cancelled":
    case "failed":
    case "trash":
      return "cancelled";
    case "refunded":
      return "returned";
    // pending, on-hold, checkout-draft, auto-draft, unknown
    default:
      return "pending";
  }
}

/** WooCommerce payment_method id -> CRM payment method. */
export function mapWooPaymentMethod(method: string): PaymentMethod {
  const m = method.toLowerCase();
  if (m === "cod") return "cod";
  if (m.includes("duitnow")) return "duitnow";
  if (m.includes("bkash")) return "bkash";
  if (m === "bacs" || m.includes("bank")) return "bank";
  return "other";
}

export function mapWooPaymentStatus(
  payload: Json,
  status: OrderStatus,
  method: PaymentMethod,
): PaymentStatus {
  if (str(payload.status).toLowerCase() === "refunded") return "refunded";
  if (str(payload.date_paid) || str(payload.date_paid_gmt)) return "paid";
  // Online payment that reached processing/completed was captured;
  // COD stays unpaid until delivery (staff mark it paid in CRM).
  if (method !== "cod" && (status === "confirmed" || status === "delivered")) {
    return "paid";
  }
  return "unpaid";
}

function fullName(part: Json): string {
  return [str(part.first_name), str(part.last_name)].filter(Boolean).join(" ");
}

function formatAddress(part: Json): string | null {
  const lines = [
    str(part.address_1),
    str(part.address_2),
    [str(part.city), str(part.state), str(part.postcode)]
      .filter(Boolean)
      .join(", "),
    str(part.country),
  ].filter(Boolean);
  return lines.length ? lines.join("\n") : null;
}

function variantOf(item: Json): string {
  const meta = Array.isArray(item.meta_data) ? item.meta_data : [];
  const parts: string[] = [];
  for (const entry of meta) {
    const e = obj(entry);
    const key = str(e.key);
    // WooCommerce stores chosen variation attributes as meta with
    // pa_* keys (or plain attribute names on some setups).
    if (key && !key.startsWith("_")) {
      const value = str(e.display_value) || str(e.value);
      if (value) parts.push(value);
    }
  }
  if (parts.length) return parts.join(" / ");
  return str(item.sku);
}

/**
 * Map a WooCommerce order payload. Returns null when the payload
 * has no usable order id (not an order payload at all).
 *
 * Money identity: the DB enforces total = subtotal + delivery -
 * discount. WooCommerce totals can include tax/fees our schema
 * doesn't model, so subtotal is derived from Woo's own total:
 * subtotal = total - shipping + discount. That keeps the CRM
 * total exactly equal to what the customer owes the store.
 */
export function mapWooOrder(
  payload: unknown,
  storeUrl?: string | null,
): MappedWooOrder | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Json;
  const externalId = str(p.id);
  if (!externalId) return null;

  const billing = obj(p.billing);
  const shipping = obj(p.shipping);
  const status = mapWooStatus(str(p.status));
  const method = mapWooPaymentMethod(str(p.payment_method));
  const paymentStatus = mapWooPaymentStatus(p, status, method);

  const total = roundMoney(Math.max(0, num(p.total)));
  const delivery = roundMoney(Math.max(0, num(p.shipping_total)));
  const discount = roundMoney(Math.max(0, num(p.discount_total)));
  const subtotal = roundMoney(Math.max(0, total - delivery + discount));
  // Re-derive discount if clamping broke the identity (exotic
  // payloads: discount > total + shipping).
  const safeDiscount = roundMoney(
    Math.min(discount, subtotal + delivery),
  );
  const safeTotal = roundMoney(subtotal + delivery - safeDiscount);

  const rawItems = Array.isArray(p.line_items) ? p.line_items : [];
  const items = rawItems.map((raw) => {
    const item = obj(raw);
    const quantity = Math.max(1, Math.trunc(num(item.quantity)) || 1);
    const unitPrice =
      item.price != null && str(item.price) !== ""
        ? roundMoney(Math.max(0, num(item.price)))
        : roundMoney(Math.max(0, num(item.total)) / quantity);
    return {
      product_name: str(item.name) || "Product",
      variant: variantOf(item),
      quantity,
      unit_price: unitPrice,
      // [CUSTOM EDIT] Product Catalog (roadmap #7)
      external_product_id: str(item.product_id) || null,
    };
  });

  const phone = str(billing.phone) || str(shipping.phone);
  const name = fullName(billing) || fullName(shipping);
  const address = formatAddress(shipping) ?? formatAddress(billing);
  const externalNumber = str(p.number) || externalId;

  const noteParts = [
    `WooCommerce order #${externalNumber}`,
    storeUrl ? `Store: ${storeUrl}` : "",
    str(p.customer_note) ? `Customer note: ${str(p.customer_note)}` : "",
  ].filter(Boolean);

  const modified = str(p.date_modified_gmt) || str(p.date_modified);
  const modifiedIso = modified
    ? new Date(
        modified.endsWith("Z") || modified.includes("+")
          ? modified
          : `${modified}Z`,
      ).toISOString()
    : null;

  // [CUSTOM EDIT] Payment Status (roadmap #4)
  const paidRaw = str(p.date_paid_gmt) || str(p.date_paid);
  const paidIso = paidRaw
    ? new Date(
        paidRaw.endsWith("Z") || paidRaw.includes("+")
          ? paidRaw
          : `${paidRaw}Z`,
      ).toISOString()
    : null;

  return {
    external_id: externalId,
    external_number: externalNumber,
    external_updated_at:
      modifiedIso && !Number.isNaN(Date.parse(modifiedIso))
        ? modifiedIso
        : null,
    status,
    currency: /^[A-Z]{3}$/.test(str(p.currency).toUpperCase())
      ? str(p.currency).toUpperCase()
      : "USD",
    subtotal,
    delivery_charge: delivery,
    discount: safeDiscount,
    total: safeTotal,
    cod_amount:
      method === "cod" && paymentStatus === "unpaid" ? safeTotal : 0,
    payment_method: method,
    payment_status: paymentStatus,
    paid_at: paidIso && !Number.isNaN(Date.parse(paidIso)) ? paidIso : null,
    customer_name: name || null,
    customer_phone: phone || null,
    customer_email: str(billing.email) || null,
    attribution: parseWooAttribution(p), // [CUSTOM EDIT] Ad Attribution
    customer_address: address,
    note: noteParts.join("\n"),
    items,
  };
}

/**
 * Out-of-order guard: apply an update only when the store's
 * date_modified is at least as new as the last one we stored.
 * Equal timestamps re-apply (idempotent replay of the same event).
 */
export function shouldApplyWooUpdate(
  storedExternalUpdatedAt: string | null,
  incomingExternalUpdatedAt: string | null,
): boolean {
  if (!storedExternalUpdatedAt || !incomingExternalUpdatedAt) return true;
  return (
    Date.parse(incomingExternalUpdatedAt) >=
    Date.parse(storedExternalUpdatedAt)
  );
}

/** True when an error means migration 076 has not applied yet. */
export function isMissingWooTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const msg = (e.message ?? "").toLowerCase();
  return (
    msg.includes("woocommerce_integrations") &&
    (msg.includes("does not exist") ||
      msg.includes("could not find the table") ||
      msg.includes("schema cache"))
  );
}
