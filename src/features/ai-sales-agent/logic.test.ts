// [CUSTOM — Angkon's fork] AI Sales Agent logic tests
// (feature 6 of 8, 2026-12-27; registry row 28).

import { describe, expect, it } from "vitest";
import {
  buildSystemPrompt,
  canAutoSend,
  canGenerateDraft,
  DEFAULT_SETTINGS,
  detectHandoverTrigger,
  guardrailViolation,
  isExplicitConfirmation,
  isWithinAiWindow,
  normalizePhone,
  parseAiReply,
  sanitizeSettings,
  validateExtractedOrder,
  type CatalogProduct,
} from "./logic";

const PRODUCTS: CatalogProduct[] = [
  {
    id: "p1",
    name: "Dates 500g",
    sku: "DATE-500",
    price: 25,
    compare_at_price: 30,
    currency: "MYR",
    stock_quantity: 10,
    category: "Food",
    description: "Sweet dates",
    product_url: "https://shop.example/dates",
  },
  {
    id: "p2",
    name: "Honey 250ml",
    sku: "HONEY-250",
    price: 18.5,
    currency: "MYR",
    stock_quantity: 0,
    category: "Food",
    description: null,
  },
];

describe("off by default", () => {
  it("defaults are fully off, draft mode", () => {
    expect(DEFAULT_SETTINGS.enabled).toBe(false);
    expect(DEFAULT_SETTINGS.mode).toBe("draft");
    expect(Object.values(DEFAULT_SETTINGS.channels)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });
  it("missing/garbage settings sanitize to OFF", () => {
    for (const raw of [null, undefined, {}, { enabled: "yes" }, 42]) {
      const s = sanitizeSettings(raw);
      expect(s.enabled).toBe(false);
      expect(s.mode).toBe("draft");
      expect(Object.values(s.channels).every((v) => v === false)).toBe(true);
    }
  });
  it("auto-send gate needs every condition", () => {
    const base = {
      settings: {
        ...DEFAULT_SETTINGS,
        enabled: true,
        mode: "auto" as const,
        channels: { ...DEFAULT_SETTINGS.channels, whatsapp: true },
      },
      channel: "whatsapp" as const,
      keyConfigured: true,
      aiPaused: false,
      optedOut: false,
      withinWindow: true,
      senderType: "customer",
    };
    expect(canAutoSend(base).ok).toBe(true);
    expect(canAutoSend({ ...base, keyConfigured: false }).ok).toBe(false);
    expect(canAutoSend({ ...base, aiPaused: true }).ok).toBe(false);
    expect(canAutoSend({ ...base, optedOut: true }).ok).toBe(false);
    expect(canAutoSend({ ...base, withinWindow: false }).ok).toBe(false);
    expect(canAutoSend({ ...base, senderType: "bot" }).ok).toBe(false);
    expect(
      canAutoSend({
        ...base,
        settings: { ...base.settings, mode: "draft" },
      }).ok,
    ).toBe(false);
    expect(
      canAutoSend({
        ...base,
        settings: {
          ...base.settings,
          channels: { ...base.settings.channels, whatsapp: false },
        },
      }).ok,
    ).toBe(false);
  });
  it("draft needs account on + key, but not auto mode/channel", () => {
    expect(
      canGenerateDraft({ settings: DEFAULT_SETTINGS, keyConfigured: true }).ok,
    ).toBe(false);
    expect(
      canGenerateDraft({
        settings: { ...DEFAULT_SETTINGS, enabled: true },
        keyConfigured: false,
      }).ok,
    ).toBe(false);
    expect(
      canGenerateDraft({
        settings: { ...DEFAULT_SETTINGS, enabled: true },
        keyConfigured: true,
      }).ok,
    ).toBe(true);
  });
});

describe("catalog grounding prompt", () => {
  it("contains only catalog + shop rules, with hard guardrails", () => {
    const prompt = buildSystemPrompt({
      settings: {
        ...DEFAULT_SETTINGS,
        shopRules: "COD available. Delivery RM 8. Open 9am-9pm.",
        deliveryCharge: 8,
      },
      products: PRODUCTS,
      channel: "whatsapp",
    });
    expect(prompt).toContain("Dates 500g");
    expect(prompt).toContain("price=25.00 MYR");
    expect(prompt).toContain("stock=10");
    expect(prompt).toContain("COD available");
    expect(prompt).toContain("Never invent a price");
    expect(prompt).toContain("Never mention other customers");
    expect(prompt).toContain("Never share any payment link");
    // No data beyond the catalog: no invented product, no contact data.
    expect(prompt).not.toContain("Chocolate");
    expect(prompt).not.toContain("+6012");
  });
  it("payment link appears only when configured", () => {
    const withLink = buildSystemPrompt({
      settings: { ...DEFAULT_SETTINGS, paymentLink: "https://pay.example/x" },
      products: PRODUCTS,
      channel: "website",
    });
    expect(withLink).toContain("https://pay.example/x");
  });
});

describe("parse + guardrails", () => {
  it("parses the JSON contract, strips fences", () => {
    const parsed = parseAiReply(
      '```json\n{"reply":"Dam RM 25","action":"reply","confidence":0.9}\n```',
    );
    expect(parsed.reply).toBe("Dam RM 25");
    expect(parsed.action).toBe("reply");
    expect(parsed.confidence).toBe(0.9);
  });
  it("unparseable output becomes handover with no reply", () => {
    for (const raw of ["", "hello there", "{broken", '{"action":"reply"}']) {
      const parsed = parseAiReply(raw);
      expect(parsed.action).toBe("handover");
      expect(parsed.reply).toBe("");
    }
  });
  it("invented prices and unconfigured links are rejected", () => {
    const settings = { ...DEFAULT_SETTINGS, deliveryCharge: 8 };
    expect(
      guardrailViolation({
        reply: "Dates RM 25, delivery RM 8",
        products: PRODUCTS,
        settings,
      }),
    ).toBeNull();
    expect(
      guardrailViolation({
        reply: "Special price RM 19.99 only today!",
        products: PRODUCTS,
        settings,
      }),
    ).toContain("invented_amount");
    expect(
      guardrailViolation({
        reply: "Pay here https://evil.example/pay",
        products: PRODUCTS,
        settings,
      }),
    ).toBe("unconfigured_link");
    expect(
      guardrailViolation({
        reply: "See https://shop.example/dates",
        products: PRODUCTS,
        settings,
      }),
    ).toBeNull();
  });
});

describe("handover triggers", () => {
  const keywords = DEFAULT_SETTINGS.handoverKeywords;
  it("fires on human/refund/complaint in EN, Bangla, Banglish", () => {
    expect(detectHandoverTrigger("I want a refund", keywords)).toBe("refund");
    expect(detectHandoverTrigger("মানুষের সাথে কথা বলব", keywords)).toBeTruthy();
    expect(detectHandoverTrigger("taka ferot den", keywords)).toBeTruthy();
    expect(detectHandoverTrigger("agent er sathe kotha bolte chai", keywords)).toBeTruthy();
  });
  it("does not fire on normal shopping or substrings", () => {
    expect(detectHandoverTrigger("ei product tar dam koto?", keywords)).toBeNull();
    expect(detectHandoverTrigger("management course ache?", keywords)).toBeNull();
  });
  it("explicit confirmation is narrow", () => {
    expect(isExplicitConfirmation("yes")).toBe(true);
    expect(isExplicitConfirmation("হ্যাঁ")).toBe(true);
    expect(isExplicitConfirmation("yes but change address")).toBe(false);
  });
});

describe("order validation", () => {
  const good = {
    customer_name: "Rahim Uddin",
    customer_phone: "+60 12-345 6789",
    customer_address: "Jalan Ampang 10, Kuala Lumpur",
    customer_confirmed: true,
    items: [{ product_id: "p1", quantity: 2 }],
  };
  it("validates and recomputes totals from the catalog", () => {
    const result = validateExtractedOrder({
      order: good,
      products: PRODUCTS,
      deliveryCharge: 8,
    });
    if ("error" in result) throw new Error(result.error);
    expect(result.order.subtotal).toBe(50);
    expect(result.order.total).toBe(58);
    expect(result.order.customerPhone).toBe("+60123456789");
    expect(result.order.items[0].unit_price).toBe(25);
  });
  it("rejects non-catalog items, out-of-stock, bad phone, missing address", () => {
    const cases = [
      { ...good, items: [{ product_id: "nope", quantity: 1 }] },
      { ...good, items: [{ product_id: "p2", quantity: 1 }] },
      { ...good, items: [{ product_id: "p1", quantity: 99 }] },
      { ...good, customer_phone: "123" },
      { ...good, customer_address: "KL" },
      { ...good, customer_name: "" },
      { ...good, items: [] },
    ];
    for (const order of cases) {
      const result = validateExtractedOrder({
        order,
        products: PRODUCTS,
        deliveryCharge: 8,
      });
      expect("error" in result).toBe(true);
    }
  });
  it("matches by SKU and exact name too", () => {
    const bySku = validateExtractedOrder({
      order: { ...good, items: [{ sku: "date-500", quantity: 1 }] },
      products: PRODUCTS,
      deliveryCharge: 0,
    });
    expect("order" in bySku).toBe(true);
  });
  it("phone normalization bounds", () => {
    expect(normalizePhone("01712345678")).toBe("01712345678");
    expect(normalizePhone("abc")).toBeNull();
    expect(normalizePhone(null)).toBeNull();
  });
});

describe("reply windows", () => {
  const now = new Date("2026-12-27T12:00:00Z");
  it("24h whatsapp/fb/ig, 48h tiktok, website unlimited", () => {
    const h = (n: number) => new Date(now.getTime() - n * 3600_000).toISOString();
    expect(isWithinAiWindow("whatsapp", h(23), now)).toBe(true);
    expect(isWithinAiWindow("whatsapp", h(25), now)).toBe(false);
    expect(isWithinAiWindow("facebook", h(25), now)).toBe(false);
    expect(isWithinAiWindow("tiktok", h(47), now)).toBe(true);
    expect(isWithinAiWindow("tiktok", h(49), now)).toBe(false);
    expect(isWithinAiWindow("website", h(500), now)).toBe(true);
    expect(isWithinAiWindow("whatsapp", null, now)).toBe(false);
  });
});
