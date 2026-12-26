// [CUSTOM — Angkon's fork] WooCommerce Sync tests (roadmap #2).
import { describe, expect, it } from "vitest";
import {
  isMissingWooTable,
  isWooOrderTopic,
  isWooPing,
  mapWooOrder,
  mapWooPaymentMethod,
  mapWooStatus,
  shouldApplyWooUpdate,
} from "./logic";
import { verifyWooSignature, wooSignature } from "./signature";

const sampleOrder = {
  id: 123,
  number: "123",
  status: "processing",
  currency: "MYR",
  date_created_gmt: "2026-12-26T06:00:00",
  date_modified_gmt: "2026-12-26T06:05:00",
  total: "85.00",
  discount_total: "5.00",
  shipping_total: "10.00",
  payment_method: "cod",
  payment_method_title: "Cash on delivery",
  date_paid: null,
  customer_note: "Call before delivery",
  billing: {
    first_name: "Rahim",
    last_name: "Uddin",
    phone: "+60123456789",
    email: "rahim@example.com",
    address_1: "12 Jalan Ampang",
    city: "Kuala Lumpur",
    state: "WP",
    postcode: "50450",
    country: "MY",
  },
  shipping: {
    first_name: "Rahim",
    last_name: "Uddin",
    address_1: "12 Jalan Ampang",
    city: "Kuala Lumpur",
    state: "WP",
    postcode: "50450",
    country: "MY",
  },
  line_items: [
    {
      // [CUSTOM EDIT] Product Catalog (roadmap #7): catalog link id.
      product_id: 42,
      name: "Power Bank 20000mAh",
      quantity: 2,
      price: 40,
      total: "80.00",
      subtotal: "80.00",
      sku: "PB-20K",
      meta_data: [{ key: "pa_color", value: "black", display_value: "Black" }],
    },
  ],
};

describe("mapWooOrder", () => {
  it("maps a COD processing order with totals identity intact", () => {
    const mapped = mapWooOrder(sampleOrder, "https://miyardokan.com")!;
    expect(mapped.external_id).toBe("123");
    expect(mapped.status).toBe("confirmed");
    expect(mapped.currency).toBe("MYR");
    expect(mapped.total).toBe(85);
    expect(mapped.delivery_charge).toBe(10);
    expect(mapped.discount).toBe(5);
    expect(mapped.subtotal).toBe(80);
    expect(mapped.subtotal + mapped.delivery_charge - mapped.discount).toBe(
      mapped.total,
    );
    expect(mapped.cod_amount).toBe(85);
    expect(mapped.payment_method).toBe("cod");
    expect(mapped.payment_status).toBe("unpaid");
    expect(mapped.customer_name).toBe("Rahim Uddin");
    expect(mapped.customer_phone).toBe("+60123456789");
    expect(mapped.customer_address).toContain("Kuala Lumpur");
    expect(mapped.items).toEqual([
      {
        product_name: "Power Bank 20000mAh",
        variant: "Black",
        quantity: 2,
        unit_price: 40,
        external_product_id: "42",
      },
    ]);
    expect(mapped.note).toContain("WooCommerce order #123");
    expect(mapped.note).toContain("Call before delivery");
    expect(mapped.external_updated_at).toBe("2026-12-26T06:05:00.000Z");
  });

  it("maps completed online-paid orders to delivered/paid, cod 0", () => {
    const mapped = mapWooOrder({
      ...sampleOrder,
      status: "completed",
      payment_method: "duitnow_qr",
      date_paid: "2026-12-26T06:01:00",
    })!;
    expect(mapped.status).toBe("delivered");
    expect(mapped.payment_method).toBe("duitnow");
    expect(mapped.payment_status).toBe("paid");
    expect(mapped.cod_amount).toBe(0);
  });

  it("returns null for non-order payloads", () => {
    expect(mapWooOrder(null)).toBeNull();
    expect(mapWooOrder({ webhook_id: 7 })).toBeNull();
    expect(mapWooOrder("nope")).toBeNull();
  });

  it("survives missing billing/shipping/items", () => {
    const mapped = mapWooOrder({ id: 9, status: "pending", total: "0" })!;
    expect(mapped.customer_name).toBeNull();
    expect(mapped.customer_phone).toBeNull();
    expect(mapped.items).toEqual([]);
    expect(mapped.total).toBe(0);
  });
});

describe("status + payment mapping", () => {
  it("maps every Woo status", () => {
    expect(mapWooStatus("pending")).toBe("pending");
    expect(mapWooStatus("on-hold")).toBe("pending");
    expect(mapWooStatus("processing")).toBe("confirmed");
    expect(mapWooStatus("completed")).toBe("delivered");
    expect(mapWooStatus("cancelled")).toBe("cancelled");
    expect(mapWooStatus("failed")).toBe("cancelled");
    expect(mapWooStatus("refunded")).toBe("returned");
  });

  it("maps payment methods", () => {
    expect(mapWooPaymentMethod("cod")).toBe("cod");
    expect(mapWooPaymentMethod("duitnow")).toBe("duitnow");
    expect(mapWooPaymentMethod("bkash")).toBe("bkash");
    expect(mapWooPaymentMethod("bacs")).toBe("bank");
    expect(mapWooPaymentMethod("stripe")).toBe("other");
  });
});

describe("topics, ping, stale guard, missing table", () => {
  it("recognizes order topics and ping", () => {
    expect(isWooOrderTopic("order.created")).toBe(true);
    expect(isWooOrderTopic("order.updated")).toBe(true);
    expect(isWooOrderTopic("product.created")).toBe(false);
    expect(isWooOrderTopic(null)).toBe(false);
    expect(isWooPing({ webhook_id: 3 })).toBe(true);
    expect(isWooPing(sampleOrder)).toBe(false);
  });

  it("skips stale out-of-order updates, replays equal ones", () => {
    expect(
      shouldApplyWooUpdate("2026-12-26T06:05:00Z", "2026-12-26T06:00:00Z"),
    ).toBe(false);
    expect(
      shouldApplyWooUpdate("2026-12-26T06:05:00Z", "2026-12-26T06:05:00Z"),
    ).toBe(true);
    expect(shouldApplyWooUpdate(null, "2026-12-26T06:05:00Z")).toBe(true);
    expect(shouldApplyWooUpdate("2026-12-26T06:05:00Z", null)).toBe(true);
  });

  it("detects missing migration 076", () => {
    expect(isMissingWooTable({ code: "42P01" })).toBe(true);
    expect(isMissingWooTable({ code: "PGRST205" })).toBe(true);
    expect(
      isMissingWooTable({
        message: "Could not find the table 'woocommerce_integrations'",
      }),
    ).toBe(true);
    expect(isMissingWooTable({ message: "permission denied" })).toBe(false);
  });
});

describe("signature verification", () => {
  const body = JSON.stringify(sampleOrder);
  const secret = "wcs_test_secret";

  it("accepts a correct HMAC-SHA256 base64 signature", () => {
    expect(verifyWooSignature(body, secret, wooSignature(body, secret))).toBe(
      true,
    );
  });

  it("rejects wrong secret, tampered body, and missing signature", () => {
    const sig = wooSignature(body, secret);
    expect(verifyWooSignature(body, "other", sig)).toBe(false);
    expect(verifyWooSignature(`${body} `, secret, sig)).toBe(false);
    expect(verifyWooSignature(body, secret, null)).toBe(false);
    expect(verifyWooSignature(body, "", sig)).toBe(false);
  });
});
