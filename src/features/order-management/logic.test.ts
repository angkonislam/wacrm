// [CUSTOM — Angkon's fork] Order Management unit tests.
import { describe, expect, it } from "vitest";
import {
  canTransition,
  computeTotals,
  formatOrderNumber,
  isMissingOrdersTable,
  isOrderNumber,
  lineTotal,
  needsConfirm,
  nextStatuses,
} from "./logic";

describe("order totals", () => {
  it("sums line totals, adds delivery, subtracts discount", () => {
    const totals = computeTotals(
      [
        { product_name: "A", variant: "", quantity: 2, unit_price: 150 },
        { product_name: "B", variant: "Red", quantity: 1, unit_price: 99.5 },
      ],
      60,
      59.5,
    );
    expect(totals).toEqual({
      subtotal: 399.5,
      delivery_charge: 60,
      discount: 59.5,
      total: 400,
    });
  });

  it("caps discount so total never goes below zero", () => {
    const totals = computeTotals(
      [{ product_name: "A", variant: "", quantity: 1, unit_price: 100 }],
      0,
      500,
    );
    expect(totals.discount).toBe(100);
    expect(totals.total).toBe(0);
  });

  it("clamps negative quantity/price/delivery to zero", () => {
    expect(
      lineTotal({ product_name: "A", variant: "", quantity: -2, unit_price: 10 }),
    ).toBe(0);
    const totals = computeTotals([], -50, -10);
    expect(totals).toEqual({
      subtotal: 0,
      delivery_charge: 0,
      discount: 0,
      total: 0,
    });
  });

  it("rounds float dust to 2 decimals", () => {
    const totals = computeTotals(
      [{ product_name: "A", variant: "", quantity: 3, unit_price: 0.1 }],
      0.2,
      0,
    );
    expect(totals.subtotal).toBe(0.3);
    expect(totals.total).toBe(0.5);
  });
});

describe("status transitions", () => {
  it("allows the forward flow", () => {
    expect(canTransition("pending", "confirmed")).toBe(true);
    expect(canTransition("confirmed", "shipped")).toBe(true);
    expect(canTransition("shipped", "delivered")).toBe(true);
  });

  it("allows cancel before delivery and return after shipping", () => {
    expect(canTransition("pending", "cancelled")).toBe(true);
    expect(canTransition("confirmed", "cancelled")).toBe(true);
    expect(canTransition("shipped", "returned")).toBe(true);
    expect(canTransition("delivered", "returned")).toBe(true);
  });

  it("blocks skipping, going backwards, and leaving terminal states", () => {
    expect(canTransition("pending", "shipped")).toBe(false);
    expect(canTransition("pending", "delivered")).toBe(false);
    expect(canTransition("delivered", "pending")).toBe(false);
    expect(canTransition("delivered", "cancelled")).toBe(false);
    expect(canTransition("cancelled", "confirmed")).toBe(false);
    expect(canTransition("returned", "delivered")).toBe(false);
    expect(nextStatuses("cancelled")).toEqual([]);
  });

  it("same status is an allowed no-op; cancel/return need confirm", () => {
    expect(canTransition("shipped", "shipped")).toBe(true);
    expect(needsConfirm("cancelled")).toBe(true);
    expect(needsConfirm("returned")).toBe(true);
    expect(needsConfirm("confirmed")).toBe(false);
  });
});

describe("order numbers", () => {
  it("formats like the DB sequence default", () => {
    expect(formatOrderNumber(1)).toBe("ORD-000001");
    expect(formatOrderNumber(123456)).toBe("ORD-123456");
    expect(formatOrderNumber(1234567)).toBe("ORD-1234567");
  });

  it("validates order numbers", () => {
    expect(isOrderNumber("ORD-000001")).toBe(true);
    expect(isOrderNumber("ORD-1")).toBe(false);
    expect(isOrderNumber("INV-000001")).toBe(false);
  });
});

describe("missing-table detection (preview before migration)", () => {
  it("detects Postgres and PostgREST missing-table errors", () => {
    expect(isMissingOrdersTable({ code: "42P01" })).toBe(true);
    expect(isMissingOrdersTable({ code: "PGRST205" })).toBe(true);
    expect(
      isMissingOrdersTable({
        message: "Could not find the table 'public.orders' in the schema cache",
      }),
    ).toBe(true);
  });

  it("does not swallow unrelated errors", () => {
    expect(isMissingOrdersTable({ code: "42501", message: "permission denied" })).toBe(false);
    expect(isMissingOrdersTable(null)).toBe(false);
    expect(isMissingOrdersTable("boom")).toBe(false);
  });
});
