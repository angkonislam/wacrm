// [CUSTOM — Angkon's fork] Customer History (roadmap feature #8).
// Pure logic: per-customer order/payment summaries, segments,
// timeline merge, repeat-order ("order again") payload, and the
// Contacts-page repeat-rate / top-customer stats. No I/O and NO
// migration — everything is computed from existing orders (#1),
// order_payments (#4), contact_notes and conversations. Money is
// always grouped PER CURRENCY (MYR and BDT are never mixed).
// Unit-tested in logic.test.ts. See README.md for definitions.

import {
  roundMoney,
  type Order,
  type OrderItemInput,
  type OrderStatus,
} from "@/features/order-management/logic";
import {
  amountDue,
  effectivePaid,
  type OrderPayment,
} from "@/features/payment-status/logic";

/**
 * Segment thresholds — the one place to tune them.
 * VIP: lifetime DELIVERED spend in a single currency reaches the
 * threshold (spend in two currencies never adds up). Currencies not
 * listed use DEFAULT_VIP_THRESHOLD in their own units.
 */
export const VIP_THRESHOLDS: Record<string, number> = {
  MYR: 500, // RM500 delivered spend
  BDT: 10000, // ৳10,000 delivered spend
};
export const DEFAULT_VIP_THRESHOLD = 500;
/** Risky needs at least this many orders, so 1 return ≠ risky. */
export const RISKY_MIN_ORDERS = 3;
/** Risky: (cancelled + returned) / total orders at or above this. */
export const RISKY_BAD_RATE = 0.4;
/** Inactive: had orders, but none in the last this many days. */
export const INACTIVE_DAYS = 60;
/** New: at most this many orders in total (0 or 1). */
export const NEW_MAX_ORDERS = 1;
/** Repeat buyer: at least this many DELIVERED orders. */
export const REPEAT_MIN_DELIVERED = 2;

export const CUSTOMER_SEGMENTS = [
  "new",
  "repeat",
  "vip",
  "risky",
  "inactive",
] as const;
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number];
export type SegmentFilter = CustomerSegment | "all";

/** The order fields history needs (a full Order also fits). */
export type HistoryOrder = Pick<
  Order,
  | "id"
  | "contact_id"
  | "order_number"
  | "status"
  | "currency"
  | "total"
  | "payment_status"
  | "created_at"
> &
  Partial<
    Pick<
      Order,
      | "customer_name"
      | "customer_phone"
      | "customer_address"
      | "delivery_charge"
      | "discount"
      | "courier_name"
      | "tracking_number"
      | "tracking_url"
      | "note"
      | "items"
    >
  >;

export type HistoryPayment = Pick<
  OrderPayment,
  "id" | "order_id" | "kind" | "amount" | "method" | "paid_at"
> &
  Partial<Pick<OrderPayment, "reference" | "note" | "source">>;

export interface CurrencyTotals {
  currency: string;
  /** Delivered-order totals — what the customer actually spent. */
  spent: number;
  /** Net collected from the payment ledger (payments − refunds). */
  collected: number;
  /** Still owed on orders that are not cancelled/returned. */
  due: number;
  orders: number;
  deliveredOrders: number;
}

export interface CustomerSummary {
  contactId: string;
  totalOrders: number;
  delivered: number;
  cancelled: number;
  returned: number;
  /** pending + confirmed + shipped. */
  inProgress: number;
  /** returned / (delivered + returned); 0 when neither happened. */
  returnRate: number;
  /** cancelled / total orders; 0 with no orders. */
  cancelRate: number;
  firstOrderAt: string | null;
  lastOrderAt: string | null;
  /** Sorted by currency code; never summed across currencies. */
  currencies: CurrencyTotals[];
  segments: CustomerSegment[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function vipThresholdFor(currency: string): number {
  return VIP_THRESHOLDS[currency.toUpperCase()] ?? DEFAULT_VIP_THRESHOLD;
}

/**
 * Segments for one customer. A customer can carry several at once
 * (e.g. VIP + inactive, repeat + risky). Definitions:
 *  - new:      0 or 1 orders in total
 *  - repeat:   2+ delivered orders
 *  - vip:      delivered spend in ONE currency ≥ its threshold
 *  - risky:    3+ orders AND (cancelled+returned) ≥ 40% of them
 *  - inactive: has ordered, but the last order is 60+ days old
 * `now` is injectable for tests.
 */
export function customerSegments(
  summary: Pick<
    CustomerSummary,
    "totalOrders" | "delivered" | "cancelled" | "returned" | "lastOrderAt" | "currencies"
  >,
  now: Date = new Date(),
): CustomerSegment[] {
  const segments: CustomerSegment[] = [];
  if (summary.totalOrders <= NEW_MAX_ORDERS) segments.push("new");
  if (summary.delivered >= REPEAT_MIN_DELIVERED) segments.push("repeat");
  if (
    summary.currencies.some(
      (c) => c.spent >= vipThresholdFor(c.currency),
    )
  ) {
    segments.push("vip");
  }
  if (
    summary.totalOrders >= RISKY_MIN_ORDERS &&
    (summary.cancelled + summary.returned) / summary.totalOrders >=
      RISKY_BAD_RATE
  ) {
    segments.push("risky");
  }
  if (
    summary.totalOrders > 0 &&
    summary.lastOrderAt &&
    now.getTime() - new Date(summary.lastOrderAt).getTime() >=
      INACTIVE_DAYS * DAY_MS
  ) {
    segments.push("inactive");
  }
  return segments;
}

export function matchesSegment(
  summary: Pick<CustomerSummary, "segments"> | null | undefined,
  filter: SegmentFilter,
): boolean {
  if (filter === "all") return true;
  // No orders at all = a brand-new customer.
  if (!summary) return filter === "new";
  return summary.segments.includes(filter);
}

/**
 * Summarize one customer's orders + payment-ledger entries.
 * Collected/due reuse payment-status rules: the ledger is truth,
 * a legacy 'paid' order with no entries counts as fully collected.
 */
export function summarizeCustomer(
  contactId: string,
  orders: HistoryOrder[],
  payments: HistoryPayment[],
  now: Date = new Date(),
): CustomerSummary {
  const entriesByOrder = new Map<string, HistoryPayment[]>();
  for (const p of payments) {
    const list = entriesByOrder.get(p.order_id) ?? [];
    list.push(p);
    entriesByOrder.set(p.order_id, list);
  }

  const byCurrency = new Map<string, CurrencyTotals>();
  const totalsFor = (currency: string): CurrencyTotals => {
    const code = (currency || "USD").toUpperCase();
    let row = byCurrency.get(code);
    if (!row) {
      row = {
        currency: code,
        spent: 0,
        collected: 0,
        due: 0,
        orders: 0,
        deliveredOrders: 0,
      };
      byCurrency.set(code, row);
    }
    return row;
  };

  let delivered = 0;
  let cancelled = 0;
  let returned = 0;
  let inProgress = 0;
  let firstOrderAt: string | null = null;
  let lastOrderAt: string | null = null;

  for (const order of orders) {
    if (order.status === "delivered") delivered++;
    else if (order.status === "cancelled") cancelled++;
    else if (order.status === "returned") returned++;
    else inProgress++;

    if (!firstOrderAt || order.created_at < firstOrderAt) {
      firstOrderAt = order.created_at;
    }
    if (!lastOrderAt || order.created_at > lastOrderAt) {
      lastOrderAt = order.created_at;
    }

    const row = totalsFor(order.currency);
    row.orders++;
    const paid = effectivePaid(
      order,
      entriesByOrder.get(order.id) ?? [],
    );
    row.collected = roundMoney(row.collected + paid);
    if (order.status === "delivered") {
      row.deliveredOrders++;
      row.spent = roundMoney(row.spent + roundMoney(order.total));
    }
    if (order.status !== "cancelled" && order.status !== "returned") {
      row.due = roundMoney(row.due + amountDue(order.total, paid));
    }
  }

  const totalOrders = orders.length;
  const base = {
    contactId,
    totalOrders,
    delivered,
    cancelled,
    returned,
    inProgress,
    returnRate:
      delivered + returned > 0 ? returned / (delivered + returned) : 0,
    cancelRate: totalOrders > 0 ? cancelled / totalOrders : 0,
    firstOrderAt,
    lastOrderAt,
    currencies: [...byCurrency.values()].sort((a, b) =>
      a.currency.localeCompare(b.currency),
    ),
  };
  return { ...base, segments: customerSegments(base, now) };
}

/**
 * Bulk version for lists: group orders by contact (orders with no
 * contact are skipped) and summarize each. Two bulk queries feed
 * this — never one query per contact row.
 */
export function summarizeCustomers(
  orders: HistoryOrder[],
  payments: HistoryPayment[],
  now: Date = new Date(),
): Map<string, CustomerSummary> {
  const ordersByContact = new Map<string, HistoryOrder[]>();
  for (const order of orders) {
    if (!order.contact_id) continue;
    const list = ordersByContact.get(order.contact_id) ?? [];
    list.push(order);
    ordersByContact.set(order.contact_id, list);
  }
  const orderContact = new Map<string, string>();
  for (const order of orders) {
    if (order.contact_id) orderContact.set(order.id, order.contact_id);
  }
  const paymentsByContact = new Map<string, HistoryPayment[]>();
  for (const payment of payments) {
    const contactId = orderContact.get(payment.order_id);
    if (!contactId) continue;
    const list = paymentsByContact.get(contactId) ?? [];
    list.push(payment);
    paymentsByContact.set(contactId, list);
  }

  const summaries = new Map<string, CustomerSummary>();
  for (const [contactId, contactOrders] of ordersByContact) {
    summaries.set(
      contactId,
      summarizeCustomer(
        contactId,
        contactOrders,
        paymentsByContact.get(contactId) ?? [],
        now,
      ),
    );
  }
  return summaries;
}

// ------------------------------------------------------------------
// Timeline
// ------------------------------------------------------------------

export interface HistoryNote {
  id: string;
  note_text: string;
  created_at: string;
}

export type TimelineEntry =
  | { kind: "order"; id: string; at: string; order: HistoryOrder }
  | { kind: "payment"; id: string; at: string; payment: HistoryPayment }
  | { kind: "note"; id: string; at: string; note: HistoryNote };

const KIND_RANK: Record<TimelineEntry["kind"], number> = {
  order: 0,
  payment: 1,
  note: 2,
};

/**
 * Orders + payments + notes merged newest-first. Same-timestamp
 * ties break order → payment → note, then by id, so the order is
 * stable across renders.
 */
export function buildTimeline(
  orders: HistoryOrder[],
  payments: HistoryPayment[],
  notes: HistoryNote[],
): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    ...orders.map(
      (order): TimelineEntry => ({
        kind: "order",
        id: `order-${order.id}`,
        at: order.created_at,
        order,
      }),
    ),
    ...payments.map(
      (payment): TimelineEntry => ({
        kind: "payment",
        id: `payment-${payment.id}`,
        at: payment.paid_at,
        payment,
      }),
    ),
    ...notes.map(
      (note): TimelineEntry => ({
        kind: "note",
        id: `note-${note.id}`,
        at: note.created_at,
        note,
      }),
    ),
  ];
  return entries.sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    if (KIND_RANK[a.kind] !== KIND_RANK[b.kind]) {
      return KIND_RANK[a.kind] - KIND_RANK[b.kind];
    }
    return a.id.localeCompare(b.id);
  });
}

/** Latest of last order / last message / contact update, for the
 *  "last interaction" line. Nulls are ignored. */
export function lastInteractionAt(
  candidates: (string | null | undefined)[],
): string | null {
  const valid = candidates.filter((c): c is string => !!c).sort();
  return valid.length ? valid[valid.length - 1] : null;
}

// ------------------------------------------------------------------
// Order again
// ------------------------------------------------------------------

export interface RepeatOrderDraft {
  contact_id: string | null;
  customer_name: string;
  customer_phone: string;
  customer_address: string;
  currency: string;
  items: OrderItemInput[];
  delivery_charge: number;
  discount: number;
}

/**
 * "Order again" payload: customer + items (with catalog links) +
 * delivery/discount are copied into the new-order form. Status,
 * payment, courier/tracking, COD and stock state are deliberately
 * NOT copied — the new order starts fresh (pending, unpaid, COD =
 * its own total), and stock moves only when it is confirmed (#7).
 */
export function buildRepeatOrder(order: HistoryOrder): RepeatOrderDraft {
  return {
    contact_id: order.contact_id,
    customer_name: order.customer_name ?? "",
    customer_phone: order.customer_phone ?? "",
    customer_address: order.customer_address ?? "",
    currency: order.currency,
    items: (order.items ?? []).map((item) => ({
      product_name: item.product_name,
      variant: item.variant ?? "",
      quantity: Math.max(1, Math.trunc(Number(item.quantity) || 1)),
      unit_price: roundMoney(Math.max(0, Number(item.unit_price) || 0)),
      product_id: item.product_id ?? null,
    })),
    delivery_charge: roundMoney(Math.max(0, order.delivery_charge ?? 0)),
    discount: roundMoney(Math.max(0, order.discount ?? 0)),
  };
}

// ------------------------------------------------------------------
// Contacts-page stats
// ------------------------------------------------------------------

export interface TopCustomer {
  contactId: string;
  name: string;
  spent: number;
  deliveredOrders: number;
}

export interface CustomerStats {
  /** Contacts with at least one order (in the loaded window). */
  customersWithOrders: number;
  /** Of those, repeat buyers (2+ delivered). */
  repeatCustomers: number;
  /** repeatCustomers / customersWithOrders; 0 when nobody ordered. */
  repeatRate: number;
  /** Top spenders per currency — currencies never merged. */
  topByCurrency: { currency: string; customers: TopCustomer[] }[];
}

export function computeCustomerStats(
  summaries: Map<string, CustomerSummary>,
  names: Map<string, string>,
  topN = 5,
): CustomerStats {
  let repeatCustomers = 0;
  const byCurrency = new Map<string, TopCustomer[]>();
  for (const summary of summaries.values()) {
    if (summary.segments.includes("repeat")) repeatCustomers++;
    for (const row of summary.currencies) {
      if (row.spent <= 0) continue;
      const list = byCurrency.get(row.currency) ?? [];
      list.push({
        contactId: summary.contactId,
        name: names.get(summary.contactId) ?? "",
        spent: row.spent,
        deliveredOrders: row.deliveredOrders,
      });
      byCurrency.set(row.currency, list);
    }
  }
  const customersWithOrders = summaries.size;
  return {
    customersWithOrders,
    repeatCustomers,
    repeatRate:
      customersWithOrders > 0 ? repeatCustomers / customersWithOrders : 0,
    topByCurrency: [...byCurrency.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, customers]) => ({
        currency,
        customers: customers
          .sort(
            (a, b) =>
              b.spent - a.spent ||
              b.deliveredOrders - a.deliveredOrders ||
              a.contactId.localeCompare(b.contactId),
          )
          .slice(0, topN),
      })),
  };
}

/** Status counts helper for badges/labels (keeps UI code thin). */
export function statusCount(
  orders: HistoryOrder[],
  status: OrderStatus,
): number {
  return orders.filter((o) => o.status === status).length;
}
