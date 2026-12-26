// [CUSTOM — Angkon's fork] Payment Status (roadmap #4) unit tests.
import { describe, expect, it } from "vitest";
import type { Order } from "@/features/order-management/logic";
import {
  amountDue,
  codCollectAmount,
  derivePaidAt,
  derivePaymentStatus,
  effectivePaid,
  isCodDue,
  isMissingPaymentsTable,
  matchesPaymentFilter,
  netPaid,
  paymentBadge,
  reconcileWooPayment,
  summarizePayments,
  totalsByCurrency,
  validatePayment,
  type OrderPayment,
} from "./logic";

let seq = 0;
function entry(
  partial: Partial<OrderPayment> & { amount: number },
): OrderPayment {
  seq += 1;
  return {
    id: `pay-${seq}`,
    account_id: "acc-1",
    order_id: "order-1",
    kind: "payment",
    method: "bkash",
    reference: null,
    note: null,
    source: "manual",
    paid_at: "2026-12-26T10:00:00.000Z",
    created_by: null,
    created_at: "2026-12-26T10:00:00.000Z",
    ...partial,
  };
}

function order(partial: Partial<Order> = {}): Order {
  return {
    id: "order-1",
    account_id: "acc-1",
    contact_id: null,
    conversation_id: null,
    order_number: "ORD-000001",
    status: "confirmed",
    source: "manual",
    currency: "BDT",
    subtotal: 1000,
    delivery_charge: 0,
    discount: 0,
    total: 1000,
    cod_amount: 1000,
    payment_method: "cod",
    payment_status: "unpaid",
    customer_name: "Dummy",
    customer_phone: "01000000000",
    customer_address: null,
    note: null,
    created_by: null,
    created_at: "2026-12-26T09:00:00.000Z",
    updated_at: "2026-12-26T09:00:00.000Z",
    ...partial,
  };
}

describe("ledger math: due / partial / overpay guard", () => {
  it("netPaid subtracts refunds", () => {
    expect(
      netPaid([entry({ amount: 400 }), entry({ amount: 100, kind: "refund" })]),
    ).toBe(300);
  });

  it("amountDue is total - paid, floored at 0", () => {
    expect(amountDue(1000, 400)).toBe(600);
    expect(amountDue(1000, 1000)).toBe(0);
    expect(amountDue(1000, 1200)).toBe(0);
  });

  it("advance payment makes the order partial with the rest due", () => {
    const o = order();
    const entries = [entry({ amount: 200 })]; // BD/MY COD advance
    expect(derivePaymentStatus(o, entries)).toBe("partial");
    expect(amountDue(o.total, effectivePaid(o, entries))).toBe(800);
  });

  it("full payment is paid; paid_at is the latest payment date", () => {
    const o = order();
    const entries = [
      entry({ amount: 200, paid_at: "2026-12-25T10:00:00.000Z" }),
      entry({ amount: 800, paid_at: "2026-12-26T10:00:00.000Z" }),
    ];
    expect(derivePaymentStatus(o, entries)).toBe("paid");
    expect(derivePaidAt(o, entries)).toBe("2026-12-26T10:00:00.000Z");
  });

  it("rejects zero/negative amounts and overpayment", () => {
    expect(validatePayment({ total: 1000, currentNet: 0, kind: "payment", amount: 0 }))
      .toEqual({ ok: false, error: "amount_required" });
    expect(validatePayment({ total: 1000, currentNet: 800, kind: "payment", amount: 201 }))
      .toEqual({ ok: false, error: "overpay" });
    expect(validatePayment({ total: 1000, currentNet: 800, kind: "payment", amount: 200 }))
      .toEqual({ ok: true, amount: 200 });
  });

  it("legacy orders without entries fall back to stored status", () => {
    expect(derivePaymentStatus(order({ payment_status: "paid" }), [])).toBe("paid");
    expect(effectivePaid(order({ payment_status: "paid" }), [])).toBe(1000);
    expect(derivePaymentStatus(order({ payment_status: "partial" }), [])).toBe("partial");
    expect(effectivePaid(order({ payment_status: "unpaid" }), [])).toBe(0);
  });
});

describe("COD collection", () => {
  it("collects the full COD amount when nothing was paid", () => {
    expect(codCollectAmount(order({ status: "delivered" }), [])).toBe(1000);
  });

  it("caps collection at the amount still due after an advance", () => {
    // cod_amount left at the full total, but 200 advance is recorded:
    // collecting must not double-count the advance.
    const o = order({ status: "delivered", cod_amount: 1000 });
    expect(codCollectAmount(o, [entry({ amount: 200 })])).toBe(800);
  });

  it("nothing to collect once paid, cancelled, or returned", () => {
    expect(codCollectAmount(order(), [entry({ amount: 1000 })])).toBe(0);
    expect(codCollectAmount(order({ status: "cancelled" }), [])).toBe(0);
    expect(codCollectAmount(order({ status: "returned" }), [])).toBe(0);
  });

  it("COD-due badge/filter only once shipped or delivered", () => {
    expect(isCodDue(order({ status: "confirmed" }), [])).toBe(false);
    expect(paymentBadge(order({ status: "confirmed" }), [])).toBe("unpaid");
    expect(isCodDue(order({ status: "shipped" }), [])).toBe(true);
    expect(paymentBadge(order({ status: "delivered" }), [])).toBe("cod_due");
    expect(matchesPaymentFilter(order({ status: "shipped" }), [], "cod")).toBe(true);
    // Still counts as unpaid underneath.
    expect(matchesPaymentFilter(order({ status: "shipped" }), [], "unpaid")).toBe(true);
    expect(
      matchesPaymentFilter(order({ status: "shipped" }), [entry({ amount: 200 })], "partial"),
    ).toBe(true);
    expect(matchesPaymentFilter(order({ status: "cancelled" }), [], "unpaid")).toBe(false);
  });
});

describe("refunds", () => {
  it("full refund flips paid -> refunded and clears paid_at", () => {
    const o = order();
    const entries = [
      entry({ amount: 1000 }),
      entry({ amount: 1000, kind: "refund" }),
    ];
    expect(derivePaymentStatus(o, entries)).toBe("refunded");
    expect(derivePaidAt(o, entries)).toBeNull();
    expect(effectivePaid(o, entries)).toBe(0);
  });

  it("partial refund leaves the order partial", () => {
    const entries = [
      entry({ amount: 1000 }),
      entry({ amount: 250, kind: "refund" }),
    ];
    expect(derivePaymentStatus(order(), entries)).toBe("partial");
    expect(amountDue(1000, netPaid(entries))).toBe(250);
  });

  it("refund cannot exceed what was collected", () => {
    expect(validatePayment({ total: 1000, currentNet: 300, kind: "refund", amount: 301 }))
      .toEqual({ ok: false, error: "refund_exceeds_paid" });
    expect(validatePayment({ total: 1000, currentNet: 300, kind: "refund", amount: 300 }))
      .toEqual({ ok: true, amount: 300 });
  });
});

describe("per-currency totals (MYR and BDT never mixed)", () => {
  it("separates currencies and excludes cancelled/returned", () => {
    const orders = [
      order({ id: "a", currency: "MYR", total: 100, cod_amount: 100, status: "shipped" }),
      order({ id: "b", currency: "BDT", total: 1000, cod_amount: 800, status: "delivered" }),
      order({ id: "c", currency: "BDT", total: 500, status: "cancelled" }),
      order({ id: "d", currency: "MYR", total: 50, cod_amount: 0, status: "delivered" }),
    ];
    const byOrder = new Map<string, OrderPayment[]>([
      ["b", [entry({ order_id: "b", amount: 200 })]],
      ["d", [entry({ order_id: "d", amount: 50 })]],
    ]);
    const rows = totalsByCurrency(orders, byOrder);
    expect(rows).toEqual([
      {
        currency: "BDT", sales: 1000, collected: 200, outstanding: 800,
        codInTransit: 0, orderCount: 1,
      },
      {
        currency: "MYR", sales: 150, collected: 50, outstanding: 100,
        codInTransit: 100, orderCount: 2,
      },
    ]);
  });

  it("summary: today/month collected by paid_at, refunds subtract", () => {
    const now = new Date(2026, 11, 26, 15, 0, 0); // local 26 Dec 2026
    const orders = [
      order({ id: "a", currency: "MYR", total: 200, cod_amount: 200, status: "shipped" }),
    ];
    const entries = [
      entry({ order_id: "a", amount: 40, paid_at: new Date(2026, 11, 26, 9).toISOString() }),
      entry({ order_id: "a", amount: 10, kind: "refund", paid_at: new Date(2026, 11, 26, 10).toISOString() }),
      entry({ order_id: "a", amount: 20, paid_at: new Date(2026, 11, 2, 9).toISOString() }),
      entry({ order_id: "a", amount: 99, paid_at: new Date(2026, 10, 30, 9).toISOString() }),
    ];
    const [row] = summarizePayments(orders, entries, now);
    expect(row.currency).toBe("MYR");
    expect(row.collectedToday).toBe(30);
    expect(row.collectedThisMonth).toBe(50);
    expect(row.outstanding).toBe(51); // 200 - net collected 149
    expect(row.codInTransit).toBe(51);
  });
});

describe("WooCommerce reconcile (ledger is never clobbered)", () => {
  it("Woo paid with no entries -> one auto entry for the full total", () => {
    expect(reconcileWooPayment({ wooStatus: "paid", total: 100, entries: [] }))
      .toEqual({ action: "create_payment", amount: 100, status: "paid" });
  });

  it("Woo paid tops up a manual advance, does not duplicate it", () => {
    expect(
      reconcileWooPayment({
        wooStatus: "paid", total: 100, entries: [entry({ amount: 30 })],
      }),
    ).toEqual({ action: "create_payment", amount: 70, status: "paid" });
  });

  it("Woo paid replay is idempotent once the ledger is full", () => {
    expect(
      reconcileWooPayment({
        wooStatus: "paid", total: 100, entries: [entry({ amount: 100 })],
      }),
    ).toEqual({ action: "none", status: "paid" });
  });

  it("Woo unpaid never clobbers COD/advance collected in the CRM", () => {
    expect(
      reconcileWooPayment({
        wooStatus: "unpaid", total: 100, entries: [entry({ amount: 100 })],
      }),
    ).toEqual({ action: "none", status: "paid" });
    expect(
      reconcileWooPayment({
        wooStatus: "unpaid", total: 100, entries: [entry({ amount: 30 })],
      }),
    ).toEqual({ action: "none", status: "partial" });
    expect(reconcileWooPayment({ wooStatus: "unpaid", total: 100, entries: [] }))
      .toEqual({ action: "none", status: "unpaid" });
  });

  it("Woo refunded records one refund of the net collected, idempotently", () => {
    expect(
      reconcileWooPayment({
        wooStatus: "refunded", total: 100, entries: [entry({ amount: 100 })],
      }),
    ).toEqual({ action: "create_refund", amount: 100, status: "refunded" });
    expect(
      reconcileWooPayment({
        wooStatus: "refunded",
        total: 100,
        entries: [entry({ amount: 100 }), entry({ amount: 100, kind: "refund" })],
      }),
    ).toEqual({ action: "none", status: "refunded" });
  });
});

describe("pre-merge guard", () => {
  it("detects missing order_payments table", () => {
    expect(isMissingPaymentsTable({ code: "PGRST205", message: "x" })).toBe(true);
    expect(
      isMissingPaymentsTable({
        message: "Could not find the table 'public.order_payments' in the schema cache",
      }),
    ).toBe(true);
    expect(isMissingPaymentsTable({ message: "permission denied" })).toBe(false);
    expect(isMissingPaymentsTable(null)).toBe(false);
  });
});
