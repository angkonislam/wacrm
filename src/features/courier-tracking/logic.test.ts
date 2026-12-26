// [CUSTOM — Angkon's fork] Courier Tracking logic tests (roadmap #3).
import { describe, expect, it } from "vitest";
import {
  COURIER_PRESETS,
  buildTrackingUrl,
  daysInTransit,
  findPreset,
  isInTransit,
  isMissingCourierColumn,
  isOverdue,
  trackingMessage,
} from "./logic";

describe("courier presets", () => {
  it("covers Malaysia and Bangladesh COD couriers", () => {
    const my = COURIER_PRESETS.filter((p) => p.country === "MY").map((p) => p.name);
    const bd = COURIER_PRESETS.filter((p) => p.country === "BD").map((p) => p.name);
    expect(my).toEqual([
      "J&T Express",
      "Pos Laju",
      "Ninja Van",
      "DHL eCommerce",
      "City-Link",
      "GDex",
    ]);
    expect(bd).toEqual(["Pathao", "Steadfast", "RedX", "eCourier", "Sundarban"]);
  });

  it("finds presets by id or display name, case-insensitively", () => {
    expect(findPreset("ninja-van-my")?.name).toBe("Ninja Van");
    expect(findPreset(" pathao ")?.name).toBe("Pathao");
    expect(findPreset("Unknown Courier")).toBeNull();
    expect(findPreset(null)).toBeNull();
  });
});

describe("buildTrackingUrl", () => {
  it("builds deep links where the pattern is publicly known", () => {
    expect(buildTrackingUrl("Ninja Van", "NVMY123456789")).toBe(
      "https://www.ninjavan.co/en-my/tracking?id=NVMY123456789",
    );
    expect(buildTrackingUrl("DHL eCommerce", "MYKSY28335")).toBe(
      "https://ecommerceportal.dhl.com/track/?ref=MYKSY28335",
    );
    expect(buildTrackingUrl("Pathao", "PTH123456")).toBe(
      "https://merchant.pathao.com/tracking?consignment_id=PTH123456",
    );
  });

  it("returns null for presets without a stable deep-link pattern", () => {
    for (const name of [
      "J&T Express",
      "Pos Laju",
      "City-Link",
      "GDex",
      "Steadfast",
      "RedX",
      "eCourier",
      "Sundarban",
    ]) {
      expect(buildTrackingUrl(name, "ABC123")).toBeNull();
    }
  });

  it("returns null for unknown courier or empty tracking number", () => {
    expect(buildTrackingUrl("Some Local Courier", "ABC123")).toBeNull();
    expect(buildTrackingUrl("Ninja Van", "")).toBeNull();
    expect(buildTrackingUrl("Ninja Van", "   ")).toBeNull();
    expect(buildTrackingUrl(null, "ABC123")).toBeNull();
  });

  it("URL-encodes the tracking number", () => {
    expect(buildTrackingUrl("Pathao", "AB C/123&x=1")).toBe(
      "https://merchant.pathao.com/tracking?consignment_id=AB%20C%2F123%26x%3D1",
    );
  });
});

describe("in-transit / overdue", () => {
  const now = new Date("2026-12-26T12:00:00Z");

  it("daysInTransit floors whole days and handles bad input", () => {
    expect(daysInTransit("2026-12-26T01:00:00Z", now)).toBe(0);
    expect(daysInTransit("2026-12-20T12:00:00Z", now)).toBe(6);
    expect(daysInTransit("2026-12-27T12:00:00Z", now)).toBe(0);
    expect(daysInTransit(null, now)).toBeNull();
    expect(daysInTransit("not-a-date", now)).toBeNull();
  });

  it("isInTransit only for shipped and not delivered", () => {
    expect(isInTransit({ status: "shipped" })).toBe(true);
    expect(isInTransit({ status: "shipped", delivered_at: "2026-12-25T00:00:00Z" })).toBe(false);
    expect(isInTransit({ status: "confirmed" })).toBe(false);
    expect(isInTransit({ status: "delivered" })).toBe(false);
  });

  it("isOverdue after more than 5 days in transit", () => {
    const shipped = (iso: string) => ({ status: "shipped", shipped_at: iso });
    expect(isOverdue(shipped("2026-12-21T12:00:00Z"), now)).toBe(false); // exactly 5
    expect(isOverdue(shipped("2026-12-20T12:00:00Z"), now)).toBe(true); // 6
    expect(isOverdue({ status: "delivered", shipped_at: "2026-12-01T00:00:00Z" }, now)).toBe(false);
    expect(isOverdue({ status: "shipped", shipped_at: null }, now)).toBe(false);
  });
});

describe("trackingMessage", () => {
  it("includes courier, tracking number and URL", () => {
    const msg = trackingMessage({
      orderNumber: "ORD-000123",
      courier: "Pathao",
      trackingNumber: "PTH123456",
      trackingUrl: "https://merchant.pathao.com/tracking?consignment_id=PTH123456",
      customerName: "Rahim",
    });
    expect(msg).toContain("Hello Rahim,");
    expect(msg).toContain("ORD-000123");
    expect(msg).toContain("Courier: Pathao");
    expect(msg).toContain("Tracking number: PTH123456");
    expect(msg).toContain("Track your parcel: https://merchant.pathao.com/");
  });

  it("omits missing pieces instead of printing blanks", () => {
    const msg = trackingMessage({ orderNumber: "ORD-000124" });
    expect(msg).toContain("Hello,");
    expect(msg).toContain("ORD-000124");
    expect(msg).not.toContain("Courier:");
    expect(msg).not.toContain("Tracking number:");
    expect(msg).not.toContain("Track your parcel:");
  });
});

describe("isMissingCourierColumn", () => {
  it("detects pre-migration errors for courier columns", () => {
    expect(
      isMissingCourierColumn({
        code: "42703",
        message: 'column orders.courier_name does not exist',
      }),
    ).toBe(true);
    expect(
      isMissingCourierColumn({
        code: "PGRST204",
        message: "Could not find the 'tracking_number' column of 'orders' in the schema cache",
      }),
    ).toBe(true);
  });

  it("does not swallow unrelated errors", () => {
    expect(isMissingCourierColumn({ code: "23505", message: "duplicate key" })).toBe(false);
    expect(isMissingCourierColumn({ code: "42703", message: "column orders.nope does not exist" })).toBe(false);
    expect(isMissingCourierColumn(null)).toBe(false);
    expect(isMissingCourierColumn("boom")).toBe(false);
  });
});
