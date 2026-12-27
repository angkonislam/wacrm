// [CUSTOM — Angkon's fork] Order Management (roadmap feature #1).
// Pure logic + types for orders: totals, status flow, order-number
// format, missing-table detection. No I/O — unit-tested in
// logic.test.ts. Schema: supabase/migrations/075_orders.sql.

// [CUSTOM EDIT] Ad Attribution (migration 094)
import type { Attribution } from "../ad-attribution/logic";

export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "shipped",
  "delivered",
  "cancelled",
  "returned",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_SOURCES = [
  "manual",
  "whatsapp",
  "woocommerce",
  "website",
] as const;
export type OrderSource =
  | (typeof ORDER_SOURCES)[number]
  // [CUSTOM EDIT] AI Sales Agent (feature 6 of 8, migration 092):
  // AI-taken orders carry source 'ai-agent' (channel in note).
  | "ai-agent"
  | "facebook"
  | "instagram"
  | "tiktok";

export const PAYMENT_METHODS = [
  "cod",
  "duitnow",
  "bkash",
  "bank",
  "other",
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = [
  "unpaid",
  "partial",
  "paid",
  "refunded",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface OrderItemInput {
  product_name: string;
  variant: string;
  quantity: number;
  unit_price: number;
  // [CUSTOM EDIT] Product Catalog (roadmap #7, migration 080):
  // optional catalog link; name/price above stay snapshots.
  // Null/absent = manual free-text item.
  product_id?: string | null;
}

export interface OrderItem extends OrderItemInput {
  id: string;
  order_id: string;
  line_total: number;
}

export interface Order {
  id: string;
  account_id: string;
  contact_id: string | null;
  conversation_id: string | null;
  order_number: string;
  status: OrderStatus;
  source: OrderSource;
  currency: string;
  subtotal: number;
  delivery_charge: number;
  discount: number;
  total: number;
  cod_amount: number;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  customer_name: string | null;
  customer_phone: string | null;
  customer_address: string | null;
  note: string | null;
  created_by: string | null;
  // [CUSTOM EDIT] WooCommerce Sync (roadmap #2, migration 076)
  external_source?: string | null;
  external_id?: string | null;
  external_updated_at?: string | null;
  // [CUSTOM EDIT] Courier Tracking (roadmap #3, migration 077) —
  // optional: absent until the migration applies (pre-merge rows).
  courier_name?: string | null;
  tracking_number?: string | null;
  tracking_url?: string | null;
  shipped_at?: string | null;
  delivered_at?: string | null;
  // [CUSTOM EDIT] Payment Status (roadmap #4, migration 078) —
  // cache derived from the order_payments ledger; optional until
  // the migration applies (pre-merge rows).
  amount_paid?: number;
  paid_at?: string | null;
  // [CUSTOM EDIT] Product Catalog (roadmap #7, migration 080)
  stock_decremented_at?: string | null;
  stock_restored_at?: string | null;
  // [CUSTOM EDIT] Ad Attribution (migration 094) — touch snapshot
  // at order time; absent until the migration applies.
  attribution?: Attribution | null;
  created_at: string;
  updated_at: string;
  items?: OrderItem[];
}

/** Round to 2 decimals — money never carries float dust into the DB. */
export function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function lineTotal(item: OrderItemInput): number {
  return roundMoney(Math.max(0, item.quantity) * Math.max(0, item.unit_price));
}

export interface OrderTotals {
  subtotal: number;
  delivery_charge: number;
  discount: number;
  total: number;
}

/**
 * Totals the same way the DB CHECK enforces them:
 * total = subtotal + delivery_charge - discount, never below 0
 * (discount is capped so the identity always holds exactly).
 */
export function computeTotals(
  items: OrderItemInput[],
  deliveryCharge: number,
  discount: number,
): OrderTotals {
  const subtotal = roundMoney(items.reduce((sum, i) => sum + lineTotal(i), 0));
  const delivery = roundMoney(Math.max(0, deliveryCharge));
  const cappedDiscount = roundMoney(
    Math.min(Math.max(0, discount), subtotal + delivery),
  );
  return {
    subtotal,
    delivery_charge: delivery,
    discount: cappedDiscount,
    total: roundMoney(subtotal + delivery - cappedDiscount),
  };
}

/**
 * Allowed status moves. Forward flow pending → confirmed → shipped →
 * delivered; cancel is possible before delivery; return only after
 * shipping/delivery. Cancelled/returned are terminal. Same-status
 * is a no-op and always allowed (idempotent saves).
 */
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["shipped", "cancelled"],
  shipped: ["delivered", "returned"],
  delivered: ["returned"],
  cancelled: [],
  returned: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return from === to || TRANSITIONS[from].includes(to);
}

export function nextStatuses(from: OrderStatus): OrderStatus[] {
  return TRANSITIONS[from];
}

/** Destructive-ish moves that need an explicit confirm in the UI. */
export function needsConfirm(to: OrderStatus): boolean {
  return to === "cancelled" || to === "returned";
}

/**
 * Order-number format. The DB generates it (sequence default in
 * migration 075: 'ORD-' || LPAD(seq, 6, '0')); this mirrors it for
 * display/tests and validates numbers coming back from the DB.
 */
export function formatOrderNumber(seq: number): string {
  return `ORD-${String(Math.max(0, Math.trunc(seq))).padStart(6, "0")}`;
}

export function isOrderNumber(value: string): boolean {
  return /^ORD-\d{6,}$/.test(value.trim());
}

/**
 * True when a Supabase/PostgREST error means the orders tables do
 * not exist yet. PR previews share the live DB, but migration 075
 * only applies on merge to main — so the preview (and live during
 * the deploy window) must show a friendly "activates after merge"
 * state instead of crashing.
 */
export function isMissingOrdersTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const msg = (e.message ?? "").toLowerCase();
  return (
    msg.includes("orders") &&
    (msg.includes("does not exist") ||
      msg.includes("could not find the table") ||
      msg.includes("schema cache"))
  );
}
