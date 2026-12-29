// [CUSTOM — Angkon's fork] Phase 2 #1: Facebook channel tests.
// Fixtures only — no real Meta calls, no DB.

import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  isWithinPrivateReplyWindow,
  isWithinReplyWindow,
  matchCommentRule,
  parseFacebookEvents,
  verifyMetaSignature,
  type CommentRule,
} from "./logic";

const SECRET = "test-app-secret";
function sign(body: string): string {
  return (
    "sha256=" + createHmac("sha256", SECRET).update(body, "utf8").digest("hex")
  );
}

describe("verifyMetaSignature", () => {
  const body = JSON.stringify({ object: "page", entry: [] });
  it("accepts a correct signature", () => {
    expect(verifyMetaSignature(body, SECRET, sign(body))).toBe(true);
  });
  it("rejects a wrong signature and tampered body", () => {
    expect(verifyMetaSignature(body, SECRET, sign("other"))).toBe(false);
    expect(verifyMetaSignature(body + " ", SECRET, sign(body))).toBe(false);
  });
  it("fails closed without secret or header", () => {
    expect(verifyMetaSignature(body, null, sign(body))).toBe(false);
    expect(verifyMetaSignature(body, "", sign(body))).toBe(false);
    expect(verifyMetaSignature(body, SECRET, null)).toBe(false);
  });
});

describe("parseFacebookEvents", () => {
  it("parses a Messenger message", () => {
    const events = parseFacebookEvents({
      object: "page",
      entry: [
        {
          id: "PAGE1",
          messaging: [
            {
              sender: { id: "PSID9" },
              recipient: { id: "PAGE1" },
              timestamp: 1766700000000,
              message: { mid: "m_1", text: "Price koto?" },
            },
          ],
        },
      ],
    });
    expect(events).toEqual([
      {
        kind: "message",
        pageId: "PAGE1",
        psid: "PSID9",
        text: "Price koto?",
        messageId: "m_1",
        timestampMs: 1766700000000,
        isEcho: false,
        attachments: [],
      },
    ]);
  });

  it("parses a post comment and skips the Page's own comment", () => {
    const events = parseFacebookEvents({
      object: "page",
      entry: [
        {
          id: "PAGE1",
          changes: [
            {
              field: "feed",
              value: {
                item: "comment",
                verb: "add",
                post_id: "PAGE1_555",
                comment_id: "555_777",
                message: "ORDER",
                created_time: 1766700000,
                from: { id: "USER3", name: "Rahim" },
              },
            },
            {
              field: "feed",
              value: {
                item: "comment",
                verb: "add",
                post_id: "PAGE1_555",
                comment_id: "555_778",
                message: "ORDER",
                from: { id: "PAGE1", name: "Miya'R Dokan" },
              },
            },
            {
              field: "feed",
              value: { item: "like", verb: "add", post_id: "PAGE1_555" },
            },
          ],
        },
      ],
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "comment",
      postId: "PAGE1_555",
      commentId: "555_777",
      commenterId: "USER3",
      text: "ORDER",
    });
  });

  it("ignores non-page payloads and junk", () => {
    expect(parseFacebookEvents(null)).toEqual([]);
    expect(parseFacebookEvents({ object: "instagram", entry: [] })).toEqual(
      [],
    );
    expect(parseFacebookEvents({ object: "page" })).toEqual([]);
  });
});

const rule = (patch: Partial<CommentRule>): CommentRule => ({
  id: "r1",
  keyword: "order",
  post_id: null,
  dm_reply_text: "DM text",
  public_reply_text: null,
  enabled: true,
  ...patch,
});

describe("matchCommentRule", () => {
  it("matches case-insensitively inside a sentence", () => {
    expect(matchCommentRule([rule({})], "I want to ORDER please", "P1")?.id).toBe(
      "r1",
    );
  });
  it("post-specific rule wins and only fires on its post", () => {
    const rules = [
      rule({ id: "any" }),
      rule({ id: "video9", post_id: "PAGE1_9" }),
    ];
    expect(matchCommentRule(rules, "order", "PAGE1_9")?.id).toBe("video9");
    expect(matchCommentRule(rules, "order", "PAGE1_10")?.id).toBe("any");
    expect(
      matchCommentRule([rule({ post_id: "PAGE1_9" })], "order", "PAGE1_10"),
    ).toBeNull();
  });
  it("disabled rules and non-matches return null", () => {
    expect(matchCommentRule([rule({ enabled: false })], "order", "P1")).toBeNull();
    expect(matchCommentRule([rule({})], "nice video", "P1")).toBeNull();
  });
});

describe("reply windows", () => {
  const now = new Date("2026-12-26T12:00:00Z");
  it("24h window", () => {
    expect(isWithinReplyWindow("2026-12-26T11:00:00Z", now)).toBe(true);
    expect(isWithinReplyWindow("2026-12-25T11:59:00Z", now)).toBe(false);
    expect(isWithinReplyWindow(null, now)).toBe(false);
  });
  it("7-day private reply window", () => {
    const sixDaysAgo = Math.floor(now.getTime() / 1000) - 6 * 86400;
    const eightDaysAgo = Math.floor(now.getTime() / 1000) - 8 * 86400;
    expect(isWithinPrivateReplyWindow(sixDaysAgo, now)).toBe(true);
    expect(isWithinPrivateReplyWindow(eightDaysAgo, now)).toBe(false);
    expect(isWithinPrivateReplyWindow(null, now)).toBe(true);
  });
});
