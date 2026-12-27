// [CUSTOM — Angkon's fork]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildPushPayload,
  isValidVapidPublicKey,
  prefAllows,
  safeNotificationUrl,
  validatePrefsPatch,
  validateSubscription,
} from "./logic";
import { generateVapidKeys } from "./webpush";

const b64url = (bytes: number, fill = 1) =>
  Buffer.alloc(bytes, fill).toString("base64url");

const goodSub = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
  expirationTime: null,
  keys: { p256dh: b64url(65, 4), auth: b64url(16, 7) },
};

describe("validateSubscription", () => {
  it("accepts a well-formed browser subscription", () => {
    expect(validateSubscription(goodSub)?.endpoint).toBe(goodSub.endpoint);
  });
  it("rejects http endpoints, bad key lengths and junk", () => {
    expect(validateSubscription({ ...goodSub, endpoint: "http://x.example/p" })).toBeNull();
    expect(
      validateSubscription({ ...goodSub, keys: { p256dh: b64url(64), auth: b64url(16) } }),
    ).toBeNull();
    expect(
      validateSubscription({ ...goodSub, keys: { p256dh: b64url(65), auth: b64url(15) } }),
    ).toBeNull();
    expect(validateSubscription(null)).toBeNull();
    expect(validateSubscription({ endpoint: "not a url", keys: goodSub.keys })).toBeNull();
    expect(
      validateSubscription({ ...goodSub, keys: { p256dh: "!!!", auth: b64url(16) } }),
    ).toBeNull();
  });
});

describe("validatePrefsPatch / prefAllows", () => {
  it("keeps only known boolean toggles", () => {
    expect(validatePrefsPatch({ notify_orders: false, evil: true })).toEqual({
      notify_orders: false,
    });
    expect(validatePrefsPatch({ notify_orders: "yes" })).toBeNull();
    expect(validatePrefsPatch({})).toBeNull();
  });
  it("defaults all on, respects toggles, test always allowed", () => {
    expect(prefAllows(null, "message")).toBe(true);
    expect(prefAllows({ notify_messages: false }, "message")).toBe(false);
    expect(prefAllows({ notify_messages: false }, "order")).toBe(true);
    expect(
      prefAllows(
        { notify_messages: false, notify_orders: false, notify_assigned: false },
        "test",
      ),
    ).toBe(true);
  });
});

describe("buildPushPayload", () => {
  it("builds message/order/assigned payloads with safe urls", () => {
    const msg = buildPushPayload({
      event: "message",
      channel: "facebook",
      senderName: "Rahim",
      preview: "  price   koto?  ",
      url: "/facebook",
    });
    expect(msg.title).toContain("Facebook");
    expect(msg.title).toContain("Rahim");
    expect(msg.body).toBe("price koto?");
    expect(msg.url).toBe("/facebook");

    const order = buildPushPayload({ event: "order", orderNumber: 1042, url: "/orders" });
    expect(order.title).toBe("New order #1042");

    const assigned = buildPushPayload({ event: "assigned" });
    expect(assigned.title).toContain("assigned");
    expect(assigned.url).toBe("/dashboard");
  });
  it("truncates long previews and rejects external urls", () => {
    const p = buildPushPayload({
      event: "message",
      preview: "x".repeat(500),
      url: "https://evil.example/phish",
    });
    expect(p.body.length).toBeLessThanOrEqual(120);
    expect(p.url).toBe("/dashboard");
    expect(safeNotificationUrl("//evil.example")).toBe("/dashboard");
    expect(safeNotificationUrl("/inbox?c=1")).toBe("/inbox?c=1");
  });
});

describe("manifest + service worker presence", () => {
  const root = join(process.cwd(), "public");
  it("manifest is installable-shaped", () => {
    const manifest = JSON.parse(readFileSync(join(root, "manifest.webmanifest"), "utf8"));
    expect(manifest.name).toBe("Miya'R Dokan CRM");
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/dashboard");
    expect(manifest.theme_color).toBe("#020617");
    expect(manifest.icons.length).toBeGreaterThan(0);
    expect(manifest.icons[0].src).toBe("/logo-icon.svg");
  });
  it("service worker never caches API/auth/data paths", () => {
    const sw = readFileSync(join(root, "sw.js"), "utf8");
    expect(sw).toContain("/offline.html");
    expect(sw).toContain('addEventListener("push"');
    expect(sw).toContain('addEventListener("notificationclick"');
    // Cache allowlist is static-only: no /api/ in the shell list.
    const shell = sw.match(/const SHELL = \[(.*?)\]/s)?.[1] ?? "";
    expect(shell).not.toContain("/api/");
    expect(sw).toContain("/_next/static/");
  });
  it("offline fallback exists and carries no data", () => {
    const html = readFileSync(join(root, "offline.html"), "utf8");
    expect(html).toContain("offline");
    expect(html).not.toContain("/api/");
  });
});

describe("isValidVapidPublicKey", () => {
  it("accepts a generated key, rejects missing/short", () => {
    const { publicKey } = generateVapidKeys();
    expect(isValidVapidPublicKey(publicKey)).toBe(true);
    expect(isValidVapidPublicKey(undefined)).toBe(false);
    expect(isValidVapidPublicKey(b64url(32))).toBe(false);
  });
});
