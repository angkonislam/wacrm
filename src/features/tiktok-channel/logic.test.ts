// [CUSTOM — Angkon's fork] Phase 2 #4: TikTok channel logic tests.
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  matchCommentRule,
  parseTikTokEvents,
  verifyTikTokSignature,
  type CommentRule,
} from "./logic";
import { isWithinReplyWindow } from "./window";

const SECRET = "test-app-secret";

function signed(body: string, ts: number, secret = SECRET) {
  const s = createHmac("sha256", secret)
    .update(`${ts}.${body}`, "utf8")
    .digest("hex");
  return `t=${ts},s=${s}`;
}

describe("verifyTikTokSignature", () => {
  const body = JSON.stringify({ event: "im_receive_msg" });
  const now = new Date("2026-12-26T12:00:00Z");
  const ts = Math.floor(now.getTime() / 1000);

  it("accepts a valid signature", () => {
    expect(verifyTikTokSignature(body, SECRET, signed(body, ts), now)).toBe(
      true,
    );
  });

  it("fails closed without secret or header", () => {
    expect(verifyTikTokSignature(body, undefined, signed(body, ts), now)).toBe(
      false,
    );
    expect(verifyTikTokSignature(body, SECRET, null, now)).toBe(false);
  });

  it("rejects wrong secret, tampered body and stale timestamp", () => {
    expect(
      verifyTikTokSignature(body, SECRET, signed(body, ts, "other"), now),
    ).toBe(false);
    expect(
      verifyTikTokSignature(body + " ", SECRET, signed(body, ts), now),
    ).toBe(false);
    const stale = ts - 3600;
    expect(
      verifyTikTokSignature(body, SECRET, signed(body, stale), now),
    ).toBe(false);
  });
});

function payload(event: string, content: Record<string, unknown>) {
  return {
    client_key: "app123",
    event,
    create_time: 1766743200,
    user_openid: "biz-open-id",
    content: JSON.stringify(content),
  };
}

describe("parseTikTokEvents", () => {
  it("parses an inbound DM (content is a JSON string)", () => {
    const events = parseTikTokEvents(
      payload("im_receive_msg", {
        from: "rofiq.my",
        to: "miyardokan",
        unique_identifier: "user-1",
        conversation_id: "conv-1",
        message_id: "msg-1",
        timestamp: 1766743200000,
        type: "text",
        text: { body: "দাম কত?" },
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "message",
      businessId: "biz-open-id",
      userId: "user-1",
      username: "rofiq.my",
      conversationId: "conv-1",
      text: "দাম কত?",
      messageId: "msg-1",
      isEcho: false,
    });
  });

  it("marks im_send_msg as echo with the customer as `to`", () => {
    const events = parseTikTokEvents(
      payload("im_send_msg", {
        from: "miyardokan",
        to: "rofiq.my",
        unique_identifier: "user-1",
        conversation_id: "conv-1",
        message_id: "msg-2",
        type: "text",
        text: { body: "RM45" },
      }),
    );
    expect(events[0].isEcho).toBe(true);
    expect(events[0].username).toBe("rofiq.my");
  });

  it("ignores read receipts, bad JSON content and junk", () => {
    expect(parseTikTokEvents(payload("im_mark_read_msg", {}))).toEqual([]);
    expect(
      parseTikTokEvents({ event: "im_receive_msg", content: "not json" }),
    ).toEqual([]);
    expect(parseTikTokEvents(null)).toEqual([]);
    expect(parseTikTokEvents({ event: "im_receive_msg", content: "{}" })).toEqual(
      [],
    );
  });
});

describe("48h reply window", () => {
  const now = new Date("2026-12-26T12:00:00Z");
  it("inside 48h yes, outside no, never messaged no", () => {
    expect(
      isWithinReplyWindow(new Date(now.getTime() - 47 * 3600e3).toISOString(), now),
    ).toBe(true);
    expect(
      isWithinReplyWindow(new Date(now.getTime() - 49 * 3600e3).toISOString(), now),
    ).toBe(false);
    expect(isWithinReplyWindow(null, now)).toBe(false);
  });
});

describe("DM keyword auto-reply matching", () => {
  const rules: CommentRule[] = [
    {
      id: "1",
      keyword: "দাম",
      post_id: null,
      dm_reply_text: "RM45, COD available",
      public_reply_text: null,
      enabled: true,
    },
    {
      id: "2",
      keyword: "offer",
      post_id: null,
      dm_reply_text: "disabled rule",
      public_reply_text: null,
      enabled: false,
    },
  ];
  it("matches keyword inside a DM, ignores disabled rules", () => {
    expect(matchCommentRule(rules, "ভাই দাম কত?", "")?.id).toBe("1");
    expect(matchCommentRule(rules, "any offer?", "")).toBeNull();
    expect(matchCommentRule(rules, "hello", "")).toBeNull();
  });
});
