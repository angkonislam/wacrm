// [CUSTOM — Angkon's fork] Phase 2 #3: Website live chat tests.
import { describe, expect, it } from "vitest";
import {
  checkSpam,
  generateSiteKey,
  isOriginAllowed,
  isPlausiblePhone,
  isValidSiteKey,
  isValidVisitorId,
  normalizeDomain,
  normalizePhone,
  parseWidgetConfig,
  sanitizePageUrl,
} from "./logic";

describe("website chat logic", () => {
  it("generates valid site keys", () => {
    expect(isValidSiteKey(generateSiteKey())).toBe(true);
    expect(isValidSiteKey("wsk_short")).toBe(false);
    expect(isValidSiteKey("")).toBe(false);
  });

  it("validates visitor UUIDs", () => {
    expect(
      isValidVisitorId("123e4567-e89b-12d3-a456-426614174000"),
    ).toBe(true);
    expect(isValidVisitorId("not-a-uuid")).toBe(false);
  });

  it("normalizes domains", () => {
    expect(normalizeDomain("https://www.MiyaRDokan.com/shop?x=1")).toBe(
      "miyardokan.com",
    );
    expect(normalizeDomain("shop.miyardokan.com:443")).toBe(
      "shop.miyardokan.com",
    );
    expect(normalizeDomain("not a domain")).toBeNull();
    expect(normalizeDomain("localhost")).toBeNull();
  });

  it("enforces the origin allowlist incl. subdomains", () => {
    expect(isOriginAllowed("https://anything.example", [])).toBe(true);
    expect(
      isOriginAllowed("https://miyardokan.com", ["miyardokan.com"]),
    ).toBe(true);
    expect(
      isOriginAllowed("https://shop.miyardokan.com", ["miyardokan.com"]),
    ).toBe(true);
    expect(
      isOriginAllowed("https://evil-miyardokan.com", ["miyardokan.com"]),
    ).toBe(false);
    expect(isOriginAllowed(null, ["miyardokan.com"])).toBe(false);
  });

  it("parses widget config with safe defaults", () => {
    const cfg = parseWidgetConfig({
      title: " Shop ",
      color: "red",
      allowedDomains: ["https://www.miyardokan.com", "bad"],
      requireContact: false,
    });
    expect(cfg.title).toBe("Shop");
    expect(cfg.color).toBe("#14532d");
    expect(cfg.allowedDomains).toEqual(["miyardokan.com"]);
    expect(cfg.requireContact).toBe(false);
    expect(parseWidgetConfig(null).greeting.length).toBeGreaterThan(0);
  });

  it("normalizes and validates phones", () => {
    expect(normalizePhone("+60 12-345 6789")).toBe("60123456789");
    expect(normalizePhone("0060 123456789")).toBe("60123456789");
    expect(isPlausiblePhone("01712345678")).toBe(true);
    expect(isPlausiblePhone("123")).toBe(false);
  });

  it("spam guard: honeypot, length, links", () => {
    expect(checkSpam("দাম কত?").ok).toBe(true);
    expect(checkSpam("hi", "bot-filled").reason).toBe("honeypot");
    expect(checkSpam("   ").reason).toBe("empty");
    expect(checkSpam("x".repeat(2001)).reason).toBe("too_long");
    expect(
      checkSpam("a https://x.co https://y.co https://z.co https://w.co")
        .reason,
    ).toBe("too_many_links");
  });

  it("sanitizes page URLs", () => {
    expect(sanitizePageUrl("https://miyardokan.com/product/x")).toContain(
      "/product/x",
    );
    expect(sanitizePageUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizePageUrl("not a url")).toBeNull();
  });
});
