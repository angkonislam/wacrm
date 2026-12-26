// [CUSTOM — Angkon's fork] Customer History tests (roadmap #8).
import { describe, expect, it } from "vitest";
import {
  buildRepeatOrder,
  buildTimeline,
  computeCustomerStats,
  customerSegments,
  lastInteractionAt,
  matchesSegment,
  summarizeCustomer,
  summarizeCustomers,
  type HistoryOrder,
  type HistoryPayment,
} from "./logic";
import type { OrderStatus } from "@/features/order-management/logic";

const NOW = new Date("2026-12-26T12:00:00Z");
let seq = 0;

function order(
  overrides: Partial<HistoryOrder> & { status?: OrderStatus } = {},
): HistoryOrder {
  seq++;
  return {
    id: `order-${seq}`,
    contact_id: "contact-1",
    order_number: `ORD-${String(seq).padStart(6, "0")}`,
    status: "delivered",
    currency: "MYR",
    total: 100,
    payment_status: "paid",
    created_at: "2026-12-20T10:00:00Z",
    ...overrides,
  };
}

function payment(
  overrides: Partial<HistoryPayment> = {},
): HistoryPayment {
  seq++;
  return {
    id: `pay-${seq}`,
    order_id: "order-1",
    kind: "payment",
    amount: 100,
    method: "cod",
    paid_at: "2026-12-21T10:00:00Z",
    ...overrides,
  };
}

describe("segments", () => {
  it("new = 0 or 1 orders; 2 orders is no longer new", () => {
    expect(summarizeCustomer("c", [], [], NOW).segments).toEqual(["new"]);
    expect(
      summarizeCustomer("c", [order()], [], NOW).segments,
    ).toContain("new");
    const two = summarizeCustomer(
      "c",
      [order({ status: "pending" }), order({ status: "cancelled" })],
      [],
      NOW,
    );
    expect(two.segments).not.toContain("new");
    // ...and not repeat either: repeat needs DELIVERED orders.
    expect(two.segments).not.toContain("repeat");
  });

  it("repeat = 2+ delivered, boundary exact", () => {
    const one = summarizeCustomer(
      "c",
      [order(), order({ status: "shipped" })],
      [],
      NOW,
    );
    expect(one.segments).not.toContain("repeat");
    const two = summarizeCustomer("c", [order(), order()], [], NOW);
    expect(two.segments).toContain("repeat");
  });

  it("VIP thresholds are per currency and never add across currencies", () => {
    // RM499 delivered: just under RM500.
    const under = summarizeCustomer(
      "c",
      [order({ total: 499 })],
      [],
      NOW,
    );
    expect(under.segments).not.toContain("vip");
    // RM500 exactly: VIP.
    const exact = summarizeCustomer(
      "c",
      [order({ total: 300 }), order({ total: 200 })],
      [],
      NOW,
    );
    expect(exact.segments).toContain("vip");
    // RM400 + ৳9,000: big combined, but neither currency reaches
    // its own threshold (RM500 / ৳10,000) — NOT VIP.
    const mixed = summarizeCustomer(
      "c",
      [
        order({ total: 400, currency: "MYR" }),
        order({ total: 9000, currency: "BDT" }),
      ],
      [],
      NOW,
    );
    expect(mixed.segments).not.toContain("vip");
    // ৳10,000 delivered in BDT alone: VIP.
    const bdt = summarizeCustomer(
      "c",
      [order({ total: 10000, currency: "BDT" })],
      [],
      NOW,
    );
    expect(bdt.segments).toContain("vip");
    // Pending/cancelled spend does not count toward VIP.
    const pending = summarizeCustomer(
      "c",
      [order({ total: 900, status: "pending" })],
      [],
      NOW,
    );
    expect(pending.segments).not.toContain("vip");
  });

  it("risky needs 3+ orders and >=40% cancelled+returned", () => {
    // 1 return out of 1: never risky (minimum count protects).
    const oneReturn = summarizeCustomer(
      "c",
      [order({ status: "returned" })],
      [],
      NOW,
    );
    expect(oneReturn.segments).not.toContain("risky");
    // 2 bad of 2: still under the minimum.
    const twoBad = summarizeCustomer(
      "c",
      [order({ status: "returned" }), order({ status: "cancelled" })],
      [],
      NOW,
    );
    expect(twoBad.segments).not.toContain("risky");
    // 2 bad of 5 = exactly 40%: risky.
    const exact = summarizeCustomer(
      "c",
      [
        order(),
        order(),
        order(),
        order({ status: "returned" }),
        order({ status: "cancelled" }),
      ],
      [],
      NOW,
    );
    expect(exact.segments).toContain("risky");
    // 1 bad of 3 = 33%: not risky.
    const under = summarizeCustomer(
      "c",
      [order(), order(), order({ status: "returned" })],
      [],
      NOW,
    );
    expect(under.segments).not.toContain("risky");
  });

  it("inactive = had orders, last one 60+ days ago (boundary exact)", () => {
    const at60 = summarizeCustomer(
      "c",
      [order({ created_at: "2026-10-27T12:00:00Z" })], // exactly 60d before NOW
      [],
      NOW,
    );
    expect(at60.segments).toContain("inactive");
    const at59 = summarizeCustomer(
      "c",
      [order({ created_at: "2026-10-28T12:00:00Z" })],
      [],
      NOW,
    );
    expect(at59.segments).not.toContain("inactive");
    // No orders at all: new, never inactive.
    expect(summarizeCustomer("c", [], [], NOW).segments).toEqual(["new"]);
    // A recent order rescues an old customer from inactive.
    const rescued = summarizeCustomer(
      "c",
      [
        order({ created_at: "2026-01-01T10:00:00Z" }),
        order({ created_at: "2026-12-25T10:00:00Z" }),
      ],
      [],
      NOW,
    );
    expect(rescued.segments).not.toContain("inactive");
  });

  it("segments can stack (VIP + repeat + inactive)", () => {
    const s = summarizeCustomer(
      "c",
      [
        order({ total: 300, created_at: "2026-08-01T10:00:00Z" }),
        order({ total: 250, created_at: "2026-08-02T10:00:00Z" }),
      ],
      [],
      NOW,
    );
    expect(s.segments).toEqual(
      expect.arrayContaining(["repeat", "vip", "inactive"]),
    );
  });

  it("matchesSegment: missing summary counts as new only", () => {
    expect(matchesSegment(undefined, "new")).toBe(true);
    expect(matchesSegment(undefined, "vip")).toBe(false);
    expect(matchesSegment(undefined, "all")).toBe(true);
    const s = summarizeCustomer("c", [order(), order()], [], NOW);
    expect(matchesSegment(s, "repeat")).toBe(true);
    expect(matchesSegment(s, "new")).toBe(false);
  });

  it("customerSegments works standalone on a partial summary", () => {
    expect(
      customerSegments(
        {
          totalOrders: 0,
          delivered: 0,
          cancelled: 0,
          returned: 0,
          lastOrderAt: null,
          currencies: [],
        },
        NOW,
      ),
    ).toEqual(["new"]);
  });
});

describe("summarizeCustomer money", () => {
  it("keeps MYR and BDT totals fully separate", () => {
    const myr = order({ id: "m1", currency: "MYR", total: 200 });
    const bdt = order({ id: "b1", currency: "BDT", total: 5000 });
    const s = summarizeCustomer(
      "c",
      [myr, bdt],
      [
        payment({ order_id: "m1", amount: 200 }),
        payment({ order_id: "b1", amount: 2000 }),
      ],
      NOW,
    );
    expect(s.currencies).toEqual([
      {
        currency: "BDT",
        spent: 5000,
        collected: 2000,
        due: 3000,
        orders: 1,
        deliveredOrders: 1,
      },
      {
        currency: "MYR",
        spent: 200,
        collected: 200,
        due: 0,
        orders: 1,
        deliveredOrders: 1,
      },
    ]);
  });

  it("spent = delivered only; due skips cancelled/returned; refunds net out", () => {
    const delivered = order({ id: "d1", total: 100 });
    const returned = order({ id: "r1", total: 80, status: "returned" });
    const cancelled = order({
      id: "x1",
      total: 60,
      status: "cancelled",
      payment_status: "unpaid",
    });
    const shipped = order({
      id: "s1",
      total: 50,
      status: "shipped",
      payment_status: "partial",
    });
    const s = summarizeCustomer(
      "c",
      [delivered, returned, cancelled, shipped],
      [
        payment({ order_id: "d1", amount: 100 }),
        payment({ order_id: "r1", amount: 80 }),
        payment({ order_id: "r1", kind: "refund", amount: 80 }),
        payment({ order_id: "s1", amount: 20 }),
      ],
      NOW,
    );
    expect(s.totalOrders).toBe(4);
    expect(s.delivered).toBe(1);
    expect(s.returned).toBe(1);
    expect(s.cancelled).toBe(1);
    expect(s.inProgress).toBe(1);
    expect(s.currencies[0].spent).toBe(100);
    expect(s.currencies[0].collected).toBe(120); // 100 + 80 − 80 + 20
    expect(s.currencies[0].due).toBe(30); // shipped 50 − 20 advance
  });

  it("legacy paid order with no ledger entries counts as collected", () => {
    const s = summarizeCustomer(
      "c",
      [order({ id: "legacy", total: 150, payment_status: "paid" })],
      [],
      NOW,
    );
    expect(s.currencies[0].collected).toBe(150);
    expect(s.currencies[0].due).toBe(0);
  });

  it("return rate = returned / (delivered + returned)", () => {
    const s = summarizeCustomer(
      "c",
      [
        order(),
        order(),
        order(),
        order({ status: "returned" }),
        order({ status: "cancelled" }),
        order({ status: "pending" }),
      ],
      [],
      NOW,
    );
    expect(s.returnRate).toBeCloseTo(0.25);
    expect(s.cancelRate).toBeCloseTo(1 / 6);
    // No delivered/returned yet: 0, never NaN.
    const none = summarizeCustomer(
      "c",
      [order({ status: "pending" })],
      [],
      NOW,
    );
    expect(none.returnRate).toBe(0);
    expect(summarizeCustomer("c", [], [], NOW).returnRate).toBe(0);
  });

  it("first/last order dates come from created_at min/max", () => {
    const s = summarizeCustomer(
      "c",
      [
        order({ created_at: "2026-12-10T10:00:00Z" }),
        order({ created_at: "2026-11-01T10:00:00Z" }),
        order({ created_at: "2026-12-20T10:00:00Z" }),
      ],
      [],
      NOW,
    );
    expect(s.firstOrderAt).toBe("2026-11-01T10:00:00Z");
    expect(s.lastOrderAt).toBe("2026-12-20T10:00:00Z");
    expect(summarizeCustomer("c", [], [], NOW).firstOrderAt).toBeNull();
  });

  it("no orders: zeroed summary, no currency rows", () => {
    const s = summarizeCustomer("c", [], [], NOW);
    expect(s.totalOrders).toBe(0);
    expect(s.currencies).toEqual([]);
  });
});

describe("summarizeCustomers (bulk)", () => {
  it("groups by contact, skips contact-less orders and orphan payments", () => {
    const a1 = order({ id: "a1", contact_id: "a" });
    const a2 = order({ id: "a2", contact_id: "a" });
    const b1 = order({ id: "b1", contact_id: "b", currency: "BDT", total: 700 });
    const orphan = order({ id: "o1", contact_id: null });
    const summaries = summarizeCustomers(
      [a1, a2, b1, orphan],
      [
        payment({ order_id: "a1", amount: 100 }),
        payment({ order_id: "o1", amount: 999 }),
        payment({ order_id: "missing", amount: 555 }),
      ],
      NOW,
    );
    expect([...summaries.keys()].sort()).toEqual(["a", "b"]);
    expect(summaries.get("a")?.totalOrders).toBe(2);
    expect(summaries.get("a")?.segments).toContain("repeat");
    expect(summaries.get("b")?.currencies[0].currency).toBe("BDT");
  });
});

describe("buildTimeline", () => {
  it("merges orders, payments and notes newest-first", () => {
    const entries = buildTimeline(
      [
        order({ id: "o-old", created_at: "2026-12-01T10:00:00Z" }),
        order({ id: "o-new", created_at: "2026-12-20T10:00:00Z" }),
      ],
      [payment({ id: "p1", paid_at: "2026-12-10T10:00:00Z" })],
      [{ id: "n1", note_text: "Called", created_at: "2026-12-15T10:00:00Z" }],
    );
    expect(entries.map((e) => e.id)).toEqual([
      "order-o-new",
      "note-n1",
      "payment-p1",
      "order-o-old",
    ]);
  });

  it("same timestamp: order before payment before note, stable by id", () => {
    const at = "2026-12-20T10:00:00Z";
    const entries = buildTimeline(
      [order({ id: "o1", created_at: at })],
      [payment({ id: "p1", paid_at: at })],
      [{ id: "n1", note_text: "x", created_at: at }],
    );
    expect(entries.map((e) => e.kind)).toEqual(["order", "payment", "note"]);
  });

  it("empty inputs give an empty timeline", () => {
    expect(buildTimeline([], [], [])).toEqual([]);
  });

  it("lastInteractionAt picks the latest non-null candidate", () => {
    expect(
      lastInteractionAt([null, "2026-12-01T00:00:00Z", undefined, "2026-12-20T00:00:00Z"]),
    ).toBe("2026-12-20T00:00:00Z");
    expect(lastInteractionAt([null, undefined])).toBeNull();
  });
});

describe("buildRepeatOrder (order again)", () => {
  it("copies customer + items + delivery/discount, nothing else", () => {
    const draft = buildRepeatOrder({
      ...order({
        id: "orig",
        contact_id: "contact-9",
        currency: "BDT",
        total: 1250,
        customer_name: "Dummy Customer",
        customer_phone: "01700000000",
        customer_address: "Dummy address",
        delivery_charge: 60,
        discount: 10,
        courier_name: "Pathao",
        tracking_number: "TRK123",
        note: "old note",
      }),
      items: [
        {
          id: "i1",
          order_id: "orig",
          product_name: "Dummy Product",
          variant: "Red",
          quantity: 2,
          unit_price: 600,
          line_total: 1200,
          product_id: "prod-1",
        },
        {
          id: "i2",
          order_id: "orig",
          product_name: "Free-text item",
          variant: "",
          quantity: 1,
          unit_price: 0,
          line_total: 0,
          product_id: null,
        },
      ],
    });
    expect(draft).toEqual({
      contact_id: "contact-9",
      customer_name: "Dummy Customer",
      customer_phone: "01700000000",
      customer_address: "Dummy address",
      currency: "BDT",
      items: [
        {
          product_name: "Dummy Product",
          variant: "Red",
          quantity: 2,
          unit_price: 600,
          product_id: "prod-1",
        },
        {
          product_name: "Free-text item",
          variant: "",
          quantity: 1,
          unit_price: 0,
          product_id: null,
        },
      ],
      delivery_charge: 60,
      discount: 10,
    });
    // No status/payment/courier/COD keys leak into the draft.
    expect(Object.keys(draft)).not.toEqual(
      expect.arrayContaining([
        "status",
        "payment_status",
        "payment_method",
        "cod_amount",
        "courier_name",
        "tracking_number",
        "note",
      ]),
    );
  });

  it("handles missing items/customer fields and clamps quantities", () => {
    const draft = buildRepeatOrder(order({ contact_id: null }));
    expect(draft.contact_id).toBeNull();
    expect(draft.items).toEqual([]);
    expect(draft.customer_name).toBe("");
    const clamped = buildRepeatOrder({
      ...order(),
      items: [
        {
          id: "i",
          order_id: "o",
          product_name: "x",
          variant: "",
          quantity: 0,
          unit_price: -5,
          line_total: 0,
        },
      ],
    });
    expect(clamped.items[0].quantity).toBe(1);
    expect(clamped.items[0].unit_price).toBe(0);
  });
});

describe("computeCustomerStats", () => {
  it("repeat rate and top customers per currency, never merged", () => {
    const orders = [
      // a: repeat, RM600 spent
      order({ id: "a1", contact_id: "a", total: 300 }),
      order({ id: "a2", contact_id: "a", total: 300 }),
      // b: one delivered, RM100
      order({ id: "b1", contact_id: "b", total: 100 }),
      // c: repeat in BDT, ৳12,000
      order({ id: "c1", contact_id: "c", currency: "BDT", total: 6000 }),
      order({ id: "c2", contact_id: "c", currency: "BDT", total: 6000 }),
      // d: ordered but cancelled — counts as a customer, not repeat
      order({ id: "d1", contact_id: "d", status: "cancelled" }),
    ];
    const summaries = summarizeCustomers(orders, [], NOW);
    const stats = computeCustomerStats(
      summaries,
      new Map([
        ["a", "A"],
        ["b", "B"],
        ["c", "C"],
        ["d", "D"],
      ]),
    );
    expect(stats.customersWithOrders).toBe(4);
    expect(stats.repeatCustomers).toBe(2);
    expect(stats.repeatRate).toBeCloseTo(0.5);
    expect(stats.topByCurrency).toEqual([
      {
        currency: "BDT",
        customers: [
          { contactId: "c", name: "C", spent: 12000, deliveredOrders: 2 },
        ],
      },
      {
        currency: "MYR",
        customers: [
          { contactId: "a", name: "A", spent: 600, deliveredOrders: 2 },
          { contactId: "b", name: "B", spent: 100, deliveredOrders: 1 },
        ],
      },
    ]);
  });

  it("caps top list at topN and handles nobody-ordered", () => {
    const orders = Array.from({ length: 7 }, (_, i) =>
      order({ id: `o${i}`, contact_id: `c${i}`, total: 100 + i }),
    );
    const stats = computeCustomerStats(
      summarizeCustomers(orders, [], NOW),
      new Map(),
    );
    expect(stats.topByCurrency[0].customers).toHaveLength(5);
    expect(stats.topByCurrency[0].customers[0].spent).toBe(106);

    const empty = computeCustomerStats(new Map(), new Map());
    expect(empty.repeatRate).toBe(0);
    expect(empty.topByCurrency).toEqual([]);
  });
});
