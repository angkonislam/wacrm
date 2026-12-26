// [CUSTOM — Angkon's fork] Payment Status (roadmap feature #4).
// Pure logic: payment ledger math (partial/advance, COD collection,
// refunds), payment badges + filters, per-currency totals/summary,
// and the WooCommerce reconcile rule. No I/O — unit-tested in
// logic.test.ts. Schema: supabase/migrations/078_order_payments.sql.
//
// Source-of-truth rule (also in README.md):
//   * The CRM payment ledger (order_payments) is the truth for money
//     actually collected/refunded. orders.amount_paid / paid_at /
//     payment_status are a cache derived from the ledger.
//   * WooCommerce is the truth for a synced order's *store* payment
//     state. A Woo update never deletes or rewrites ledger entries:
//       - Woo says paid  -> top the ledger up to the order total
//         with ONE auto entry (source 'woocommerce') for the amount
//         still due; if nothing is due, do nothing (idempotent).
//       - Woo says refunded -> one auto refund entry for the net
//         collected amount; if net is 0, do nothing.
//       - Woo says unpaid -> ledger wins: manual entries (advance,
//         COD collected in CRM) are kept and payment_status stays
//         derived from the ledger, never clobbered back to unpaid.
//   * Orders with no ledger entries (pre-#4 rows the migration could
//     not backfill, e.g. legacy 'partial' with unknown amount) fall
//     back to the stored payment_status until the first entry lands.

import {
  roundMoney,
  type Order,
  type PaymentMethod,
  type PaymentStatus,
} from "@/features/order-management/logic";

export const PAYMENT_KINDS = ["payment", "refund"] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

export const PAYMENT_SOURCES = [
  "manual",
  "cod_collection",
  "woocommerce",
] as const;
export type PaymentSource = (typeof PAYMENT_SOURCES)[number];

/** One row of order_payments (migration 078). Amount is always > 0;
 *  direction comes from `kind`. */
export interface OrderPayment {
  id: string;
  account_id: string;
  order_id: string;
  kind: PaymentKind;
  amount: number;
  method: PaymentMethod;
  reference: string | null;
  note: string | null;
  source: PaymentSource;
  paid_at: string;
  created_by: string | null;
  created_at: string;
}

const EPS = 0.005;

/** Net collected: payments minus refunds, never float dust. */
export function netPaid(entries: Pick<OrderPayment, "kind" | "amount">[]): number {
  return roundMoney(
    entries.reduce(
      (sum, e) => sum + (e.kind === "refund" ? -1 : 1) * (Number(e.amount) || 0),
      0,
    ),
  );
}

/** What the customer still owes: total − paid, floored at 0. */
export function amountDue(total: number, paid: number): number {
  return roundMoney(Math.max(0, roundMoney(total) - roundMoney(paid)));
}

/**
 * Effective collected amount for display/guards. With ledger
 * entries the ledger wins; without any, a legacy 'paid' order
 * counts as fully collected (the migration backfills an opening
 * entry for those, so this is mainly the pre-merge window).
 */
export function effectivePaid(
  order: Pick<Order, "total" | "payment_status">,
  entries: Pick<OrderPayment, "kind" | "amount">[],
): number {
  if (entries.length) return Math.max(0, netPaid(entries));
  return order.payment_status === "paid" ? roundMoney(order.total) : 0;
}

/** Derive unpaid / partial / paid / refunded from the ledger. */
export function derivePaymentStatus(
  order: Pick<Order, "total" | "payment_status">,
  entries: Pick<OrderPayment, "kind" | "amount">[],
): PaymentStatus {
  if (!entries.length) return order.payment_status;
  const paid = netPaid(entries);
  const refunded = entries.some((e) => e.kind === "refund");
  if (paid <= EPS) return refunded ? "refunded" : "unpaid";
  if (paid + EPS >= roundMoney(order.total)) return "paid";
  return "partial";
}

/**
 * When the order became fully paid: the latest payment date, but
 * only while it actually is fully paid (a later refund clears it).
 */
export function derivePaidAt(
  order: Pick<Order, "total" | "payment_status">,
  entries: Pick<OrderPayment, "kind" | "amount" | "paid_at">[],
): string | null {
  if (derivePaymentStatus(order, entries) !== "paid") return null;
  const dates = entries
    .filter((e) => e.kind === "payment")
    .map((e) => e.paid_at)
    .sort();
  return dates.length ? dates[dates.length - 1] : null;
}

export type PaymentValidation =
  | { ok: true; amount: number }
  | { ok: false; error: "amount_required" | "overpay" | "refund_exceeds_paid" };

/** Guard a new ledger entry: positive amount, no overpayment,
 *  refunds never exceed what was actually collected. */
export function validatePayment(input: {
  total: number;
  currentNet: number;
  kind: PaymentKind;
  amount: number;
}): PaymentValidation {
  const amount = roundMoney(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "amount_required" };
  }
  if (input.kind === "payment") {
    if (input.currentNet + amount > roundMoney(input.total) + EPS) {
      return { ok: false, error: "overpay" };
    }
  } else if (amount > input.currentNet + EPS) {
    return { ok: false, error: "refund_exceeds_paid" };
  }
  return { ok: true, amount };
}

/**
 * One-tap COD collection amount: the COD amount still to collect,
 * capped at what is actually due (an advance already recorded in
 * the ledger must not be collected twice). 0 = nothing to collect.
 */
export function codCollectAmount(
  order: Pick<Order, "total" | "cod_amount" | "payment_status" | "status">,
  entries: Pick<OrderPayment, "kind" | "amount">[],
): number {
  if (order.status === "cancelled" || order.status === "returned") return 0;
  const due = amountDue(order.total, effectivePaid(order, entries));
  return roundMoney(Math.min(Math.max(0, roundMoney(order.cod_amount)), due));
}

/** COD money is with the courier/customer now (shipped or delivered,
 *  still due) — distinct from a merely unpaid order not yet shipped. */
export function isCodDue(
  order: Pick<
    Order,
    "total" | "cod_amount" | "payment_status" | "status"
  >,
  entries: Pick<OrderPayment, "kind" | "amount">[],
): boolean {
  return (
    (order.status === "shipped" || order.status === "delivered") &&
    codCollectAmount(order, entries) > EPS
  );
}

export type PaymentBadge = PaymentStatus | "cod_due";

/** List badge: COD-due is shown distinctly once the parcel is out. */
export function paymentBadge(
  order: Pick<Order, "total" | "cod_amount" | "payment_status" | "status">,
  entries: Pick<OrderPayment, "kind" | "amount">[],
): PaymentBadge {
  if (isCodDue(order, entries)) return "cod_due";
  return derivePaymentStatus(order, entries);
}

export const PAYMENT_FILTERS = ["all", "cod", "unpaid", "partial"] as const;
export type PaymentFilter = (typeof PAYMENT_FILTERS)[number];

export function matchesPaymentFilter(
  order: Pick<Order, "total" | "cod_amount" | "payment_status" | "status">,
  entries: Pick<OrderPayment, "kind" | "amount">[],
  filter: PaymentFilter,
): boolean {
  if (filter === "all") return true;
  if (order.status === "cancelled" || order.status === "returned") return false;
  if (filter === "cod") return isCodDue(order, entries);
  const status = derivePaymentStatus(order, entries);
  // A COD-due order is also unpaid/partial underneath — it belongs
  // in those lists too, not only in the COD chip.
  return status === filter;
}

export interface CurrencyTotals {
  currency: string;
  /** Order totals, cancelled/returned excluded. */
  sales: number;
  /** Net collected (payments − refunds) on those orders. */
  collected: number;
  /** Still owed on those orders. */
  outstanding: number;
  /** COD cash currently with couriers (shipped, not delivered). */
  codInTransit: number;
  orderCount: number;
}

/**
 * Totals grouped per currency — MYR and BDT are NEVER mixed.
 * Cancelled/returned orders are excluded from sales/outstanding
 * (a refunded return nets to ~0 collected anyway).
 */
export function totalsByCurrency(
  orders: Order[],
  entriesByOrder: Map<string, OrderPayment[]>,
): CurrencyTotals[] {
  const map = new Map<string, CurrencyTotals>();
  for (const order of orders) {
    if (order.status === "cancelled" || order.status === "returned") continue;
    const entries = entriesByOrder.get(order.id) ?? [];
    const paid = effectivePaid(order, entries);
    const row =
      map.get(order.currency) ??
      ({
        currency: order.currency,
        sales: 0,
        collected: 0,
        outstanding: 0,
        codInTransit: 0,
        orderCount: 0,
      } satisfies CurrencyTotals);
    row.sales = roundMoney(row.sales + order.total);
    row.collected = roundMoney(row.collected + paid);
    row.outstanding = roundMoney(
      row.outstanding + amountDue(order.total, paid),
    );
    if (order.status === "shipped") {
      row.codInTransit = roundMoney(
        row.codInTransit + codCollectAmount(order, entries),
      );
    }
    row.orderCount += 1;
    map.set(order.currency, row);
  }
  return [...map.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

export interface CurrencySummary extends CurrencyTotals {
  collectedToday: number;
  collectedThisMonth: number;
}

/**
 * Orders-page summary cards, per currency: collected today / this
 * month (by ledger paid_at, refunds subtract in their period),
 * outstanding, COD in-transit receivable. `now` is injectable for
 * tests; day/month boundaries are the viewer's local time.
 */
export function summarizePayments(
  orders: Order[],
  entries: OrderPayment[],
  now: Date = new Date(),
): CurrencySummary[] {
  const byOrder = new Map<string, OrderPayment[]>();
  const currencyOf = new Map<string, string>();
  for (const o of orders) currencyOf.set(o.id, o.currency);
  for (const e of entries) {
    const list = byOrder.get(e.order_id) ?? [];
    list.push(e);
    byOrder.set(e.order_id, list);
  }
  const rows = new Map<string, CurrencySummary>(
    totalsByCurrency(orders, byOrder).map((r) => [
      r.currency,
      { ...r, collectedToday: 0, collectedThisMonth: 0 },
    ]),
  );
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  for (const e of entries) {
    const currency = currencyOf.get(e.order_id);
    if (!currency) continue;
    const at = new Date(e.paid_at);
    if (Number.isNaN(at.getTime()) || at < startOfMonth) continue;
    const row =
      rows.get(currency) ??
      ({
        currency,
        sales: 0,
        collected: 0,
        outstanding: 0,
        codInTransit: 0,
        orderCount: 0,
        collectedToday: 0,
        collectedThisMonth: 0,
      } satisfies CurrencySummary);
    const signed = (e.kind === "refund" ? -1 : 1) * (Number(e.amount) || 0);
    row.collectedThisMonth = roundMoney(row.collectedThisMonth + signed);
    if (at >= startOfDay) {
      row.collectedToday = roundMoney(row.collectedToday + signed);
    }
    rows.set(currency, row);
  }
  return [...rows.values()].sort((a, b) =>
    a.currency.localeCompare(b.currency),
  );
}

export type WooReconcileAction =
  | { action: "none"; status: PaymentStatus }
  | { action: "create_payment"; amount: number; status: "paid" }
  | { action: "create_refund"; amount: number; status: "refunded" };

/**
 * WooCommerce reconcile (see source-of-truth rule at the top).
 * Given the store's mapped payment status and the current ledger,
 * decide the single auto entry (if any) and the payment_status to
 * store on the order. Manual ledger entries are never removed or
 * rewritten; a Woo "unpaid" can never clobber collected money.
 */
export function reconcileWooPayment(input: {
  wooStatus: PaymentStatus;
  total: number;
  entries: Pick<OrderPayment, "kind" | "amount">[];
}): WooReconcileAction {
  const { wooStatus, total, entries } = input;
  const net = entries.length ? Math.max(0, netPaid(entries)) : 0;
  if (wooStatus === "paid") {
    const due = amountDue(total, net);
    if (due > EPS) return { action: "create_payment", amount: due, status: "paid" };
    return { action: "none", status: "paid" };
  }
  if (wooStatus === "refunded") {
    if (net > EPS) return { action: "create_refund", amount: net, status: "refunded" };
    return { action: "none", status: "refunded" };
  }
  // Woo unpaid/partial: the ledger (advance, COD collected) wins.
  if (entries.length) {
    return {
      action: "none",
      status: derivePaymentStatus(
        { total, payment_status: wooStatus },
        entries,
      ),
    };
  }
  return { action: "none", status: wooStatus };
}

/** True when an error means migration 078 has not applied yet
 *  (PR preview / deploy window): payment UI shows a pending note
 *  and the rest of Orders keeps working. */
export function isMissingPaymentsTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const msg = (e.message ?? "").toLowerCase();
  return (
    (msg.includes("order_payments") || msg.includes("amount_paid")) &&
    (msg.includes("does not exist") ||
      msg.includes("could not find") ||
      msg.includes("schema cache"))
  );
}
