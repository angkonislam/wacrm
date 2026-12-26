// [CUSTOM — Angkon's fork] Product Catalog tests (roadmap #7).
import { describe, expect, it } from "vitest";
import {
  isMissingProductsTable,
  isWooProductTopic,
  mapWooProduct,
  parseProductsCsv,
  productMessage,
  productsToCsv,
  stockActionForStatus,
  stockState,
  type OrderStockFlags,
  type Product,
} from "./logic";
import type { OrderStatus } from "@/features/order-management/logic";

describe("stockState / low-stock logic", () => {
  it("out of stock at 0, even with a threshold", () => {
    expect(stockState({ stock_quantity: 0, low_stock_threshold: 5 })).toBe("out");
  });
  it("low at or under threshold, ok above it", () => {
    expect(stockState({ stock_quantity: 5, low_stock_threshold: 5 })).toBe("low");
    expect(stockState({ stock_quantity: 1, low_stock_threshold: 5 })).toBe("low");
    expect(stockState({ stock_quantity: 6, low_stock_threshold: 5 })).toBe("ok");
  });
  it("threshold 0 disables the low warning", () => {
    expect(stockState({ stock_quantity: 1, low_stock_threshold: 0 })).toBe("ok");
  });
});

describe("order stock idempotency (transition rules)", () => {
  // Simulate the flag lifecycle the RPC maintains: applying an
  // action stamps its flag; replaying must decide "null".
  function runSequence(statuses: OrderStatus[]) {
    const flags: OrderStockFlags = {};
    const actions: (string | null)[] = [];
    for (const s of statuses) {
      const action = stockActionForStatus(s, flags);
      actions.push(action);
      if (action === "decrement") flags.stock_decremented_at = "t";
      if (action === "restore") flags.stock_restored_at = "t";
    }
    return actions;
  }

  it("pending holds no stock; confirm decrements once", () => {
    expect(runSequence(["pending", "confirmed", "confirmed", "shipped", "delivered"])).toEqual([
      null,
      "decrement",
      null,
      null,
      null,
    ]);
  });

  it("cancel after confirm restores once; replays are no-ops", () => {
    expect(runSequence(["confirmed", "cancelled", "cancelled"])).toEqual([
      "decrement",
      "restore",
      null,
    ]);
  });

  it("cancel from pending restores nothing (nothing was taken)", () => {
    expect(runSequence(["pending", "cancelled"])).toEqual([null, null]);
  });

  it("return after delivery restores once", () => {
    expect(runSequence(["confirmed", "shipped", "delivered", "returned", "returned"])).toEqual([
      "decrement",
      null,
      null,
      "restore",
      null,
    ]);
  });

  it("jumping straight to delivered (Woo completed) still decrements", () => {
    expect(runSequence(["delivered"])).toEqual(["decrement"]);
  });
});

describe("productMessage", () => {
  const fmt = (n: number) => `RM ${n.toFixed(2)}`;
  it("name, SKU, price, links", () => {
    expect(
      productMessage(
        {
          name: "Honey 500g",
          sku: "HNY-500",
          price: 35,
          compare_at_price: 45,
          image_url: "https://img.example/h.jpg",
          product_url: "https://shop.example/honey",
        },
        fmt,
      ),
    ).toBe(
      "Honey 500g\nSKU: HNY-500\nPrice: RM 35.00 (was RM 45.00)\nhttps://shop.example/honey\nhttps://img.example/h.jpg",
    );
  });
  it("omits empty parts", () => {
    expect(
      productMessage(
        { name: "Soap", sku: null, price: 10, compare_at_price: null, image_url: null, product_url: null },
        fmt,
      ),
    ).toBe("Soap\nPrice: RM 10.00");
  });
});

describe("CSV roundtrip", () => {
  const product = {
    name: 'Honey, "Raw" 500g',
    sku: "HNY-500",
    price: 35.5,
    compare_at_price: 45,
    currency: "MYR",
    stock_quantity: 12,
    low_stock_threshold: 3,
    category: "Food",
    image_url: "https://img.example/h.jpg",
    product_url: null,
    description: "Line one\nLine two",
    is_active: true,
  } satisfies Partial<Product>;

  it("export -> import returns the same rows", () => {
    const csv = productsToCsv([product as Product]);
    const { rows, skippedLines } = parseProductsCsv(csv, "USD");
    expect(skippedLines).toEqual([]);
    expect(rows).toEqual([product]);
  });

  it("archived exports as no and imports inactive", () => {
    const csv = productsToCsv([{ ...product, is_active: false } as Product]);
    expect(parseProductsCsv(csv, "MYR").rows[0].is_active).toBe(false);
  });

  it("skips nameless rows and defaults currency/threshold", () => {
    const { rows, skippedLines } = parseProductsCsv(
      "name,sku,price,stock_quantity\n,NOPE,10,2\nTea,TEA-1,20,7\n",
      "BDT",
    );
    expect(skippedLines).toEqual([2]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: "Tea",
      currency: "BDT",
      low_stock_threshold: 5,
      stock_quantity: 7,
      is_active: true,
    });
  });
});

describe("WooCommerce product mapping", () => {
  const payload = {
    id: 42,
    name: "Honey 500g",
    sku: "HNY-500",
    status: "publish",
    regular_price: "45.00",
    sale_price: "35.00",
    price: "35.00",
    manage_stock: true,
    stock_quantity: 12,
    stock_status: "instock",
    categories: [{ id: 3, name: "Food" }],
    images: [{ src: "https://img.example/h.jpg" }],
    permalink: "https://shop.example/product/honey",
    short_description: "<p>Pure <b>raw</b> honey &amp; wax</p>",
    date_modified_gmt: "2026-12-26T10:00:00",
  };

  it("maps created/updated payloads (sale price + compare-at)", () => {
    const mapped = mapWooProduct(payload, "product.updated", "MYR");
    expect(mapped).toMatchObject({
      external_id: "42",
      name: "Honey 500g",
      sku: "HNY-500",
      price: 35,
      compare_at_price: 45,
      currency: "MYR",
      stock_quantity: 12,
      category: "Food",
      image_url: "https://img.example/h.jpg",
      product_url: "https://shop.example/product/honey",
      description: "Pure raw honey & wax",
      is_active: true,
    });
    expect(mapped?.external_updated_at).toBe("2026-12-26T10:00:00.000Z");
  });

  it("dedupe key is the Woo id as string", () => {
    expect(mapWooProduct(payload, "product.created", "MYR")?.external_id).toBe("42");
    expect(mapWooProduct({ ...payload, id: "42" }, "product.updated", "MYR")?.external_id).toBe("42");
  });

  it("deleted / trash / draft archive the product", () => {
    expect(mapWooProduct({ id: 42 }, "product.deleted", "MYR")?.is_active).toBe(false);
    expect(mapWooProduct({ ...payload, status: "trash" }, "product.updated", "MYR")?.is_active).toBe(false);
    expect(mapWooProduct({ ...payload, status: "draft" }, "product.updated", "MYR")?.is_active).toBe(false);
  });

  it("unmanaged stock: outofstock = 0, instock = keep CRM count (-1)", () => {
    expect(
      mapWooProduct({ ...payload, manage_stock: false, stock_status: "outofstock" }, "product.updated", "MYR")
        ?.stock_quantity,
    ).toBe(0);
    expect(
      mapWooProduct({ ...payload, manage_stock: false, stock_status: "instock" }, "product.updated", "MYR")
        ?.stock_quantity,
    ).toBe(-1);
  });

  it("rejects payloads without an id; topics are exact", () => {
    expect(mapWooProduct({ name: "x" }, "product.created", "MYR")).toBeNull();
    expect(isWooProductTopic("product.deleted")).toBe(true);
    expect(isWooProductTopic("order.created")).toBe(false);
    expect(isWooProductTopic(null)).toBe(false);
  });
});

describe("missing-table guard", () => {
  it("detects pre-merge errors only", () => {
    expect(isMissingProductsTable({ code: "PGRST205", message: "products" })).toBe(true);
    expect(
      isMissingProductsTable({ message: "Could not find the table 'public.products' in the schema cache" }),
    ).toBe(true);
    expect(isMissingProductsTable({ message: "permission denied" })).toBe(false);
    expect(isMissingProductsTable(null)).toBe(false);
  });
});
