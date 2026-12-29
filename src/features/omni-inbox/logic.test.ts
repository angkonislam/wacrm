// [CUSTOM — Angkon's fork] Omni Inbox logic tests.
import { describe, expect, it } from "vitest";
import {
  filterOmni,
  omniHref,
  omniUnreadTotal,
  sortOmni,
  type OmniConversation,
} from "./logic";

const row = (p: Partial<OmniConversation>): OmniConversation => ({
  id: "1",
  channel: "website",
  displayName: "Rahim",
  phone: "+60123456789",
  email: null,
  pageUrl: null,
  subject: null,
  lastMessageText: "hello",
  lastMessageAt: "2026-12-29T10:00:00Z",
  unreadCount: 0,
  ...p,
});

describe("omni inbox logic", () => {
  it("routes each channel to its existing panel, deep-linked", () => {
    expect(omniHref(row({ channel: "whatsapp", id: "a" }))).toBe("/inbox?c=a");
    expect(omniHref(row({ channel: "website", id: "b" }))).toBe("/website?c=b");
    expect(omniHref(row({ channel: "email", id: "c" }))).toBe("/email?c=c");
    expect(omniHref(row({ channel: "facebook", id: "d" }))).toBe("/facebook?c=d");
  });

  it("sorts latest first, no-message rows last", () => {
    const sorted = sortOmni([
      row({ id: "old", lastMessageAt: "2026-12-28T10:00:00Z" }),
      row({ id: "none", lastMessageAt: null }),
      row({ id: "new", lastMessageAt: "2026-12-29T12:00:00Z" }),
    ]);
    expect(sorted.map((r) => r.id)).toEqual(["new", "old", "none"]);
  });

  it("filters by channel and search text incl. phone", () => {
    const rows = [
      row({ id: "1", channel: "website" }),
      row({ id: "2", channel: "whatsapp", displayName: "Karim", phone: "+8801712" }),
    ];
    expect(filterOmni(rows, "whatsapp", "").map((r) => r.id)).toEqual(["2"]);
    expect(filterOmni(rows, "all", "6012345").map((r) => r.id)).toEqual(["1"]);
    expect(filterOmni(rows, "all", "zzz")).toEqual([]);
  });

  it("sums unread across channels", () => {
    expect(omniUnreadTotal([row({ unreadCount: 2 }), row({ unreadCount: 3 })])).toBe(5);
  });
});
