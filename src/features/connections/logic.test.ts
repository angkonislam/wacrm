// [CUSTOM — Angkon's fork] Connections hub logic tests.
import { describe, expect, it } from "vitest";
import {
  CONNECTION_CARDS,
  channelStatus,
  deriveState,
  emptyStatuses,
  settingsHref,
} from "./logic";

describe("connections catalogue", () => {
  it("has 9 cards (FB and IG separate) each opening a settings tab", () => {
    expect(CONNECTION_CARDS).toHaveLength(9);
    expect(CONNECTION_CARDS.map((c) => c.id)).toEqual([
      "whatsapp",
      "facebook",
      "instagram",
      "tiktok",
      "website",
      "email",
      "woocommerce",
      "ai-agent",
      "notifications",
    ]);
    for (const card of CONNECTION_CARDS) {
      expect(settingsHref(card)).toBe(`/connections?setup=${card.settingsTab}`);
    }
    // Notifications setup lives in the Mobile app section.
    expect(settingsHref(CONNECTION_CARDS[8])).toBe("/connections?setup=mobile");
  });
});

describe("deriveState", () => {
  it("configured+enabled = connected", () => {
    expect(deriveState(true, true)).toBe("connected");
  });
  it("configured but off = disabled", () => {
    expect(deriveState(true, false)).toBe("disabled");
  });
  it("not configured = not-connected even if enabled flag is on", () => {
    expect(deriveState(false, true)).toBe("not-connected");
    expect(deriveState(false, false)).toBe("not-connected");
  });
});

describe("channelStatus", () => {
  it("facebook needs token + page id", () => {
    expect(
      channelStatus("facebook", { hasToken: true, external_id: "123" }).state,
    ).toBe("connected");
    expect(channelStatus("facebook", { external_id: "123" }).state).toBe(
      "not-connected",
    );
    expect(channelStatus("facebook", null).state).toBe("not-connected");
  });
  it("website only needs its site key", () => {
    const s = channelStatus("website", {
      external_id: "wsk_x",
      last_event_at: "2026-12-27T00:00:00Z",
    });
    expect(s.state).toBe("connected");
    expect(s.lastActivityAt).toBe("2026-12-27T00:00:00Z");
  });
  it("configured but disabled channel shows disabled", () => {
    expect(
      channelStatus("tiktok", {
        hasToken: true,
        external_id: "u1",
        enabled: false,
      }).state,
    ).toBe("disabled");
  });
});

describe("emptyStatuses", () => {
  it("covers every card as not-connected", () => {
    const all = emptyStatuses();
    expect(all).toHaveLength(CONNECTION_CARDS.length);
    expect(all.every((s) => s.state === "not-connected")).toBe(true);
  });
});
