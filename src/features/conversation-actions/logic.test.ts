// [CUSTOM — Angkon's fork]
import { describe, expect, it } from "vitest";
import { minRoleForAction, parseActionRequest, tableForChannel, updateForAction } from "./logic";

describe("conversation actions logic", () => {
  it("parses valid request", () => {
    expect(parseActionRequest({ action: "archive", items: [{ id: "1", channel: "email" }] }))
      .toEqual({ action: "archive", items: [{ id: "1", channel: "email" }] });
  });
  it("rejects bad action/channel/empty", () => {
    expect(parseActionRequest({ action: "x", items: [{ id: "1", channel: "email" }] })).toBeNull();
    expect(parseActionRequest({ action: "archive", items: [{ id: "1", channel: "sms" }] })).toBeNull();
    expect(parseActionRequest({ action: "archive", items: [] })).toBeNull();
  });
  it("delete needs admin, others agent", () => {
    expect(minRoleForAction("delete")).toBe("admin");
    expect(minRoleForAction("archive")).toBe("agent");
    expect(minRoleForAction("mark_unread")).toBe("agent");
  });
  it("maps tables and updates", () => {
    expect(tableForChannel("whatsapp")).toBe("conversations");
    expect(tableForChannel("facebook")).toBe("channel_conversations");
    expect(updateForAction("archive", "T")).toEqual({ archived_at: "T" });
    expect(updateForAction("mark_unread", "T")).toEqual({ unread_count: 1 });
    expect(updateForAction("delete", "T")).toBeNull();
  });
});
