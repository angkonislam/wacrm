// [CUSTOM — Angkon's fork] Phase 2 #2: Instagram channel tests.
// Fixtures only — no real Meta calls, no DB.

import { describe, expect, it } from "vitest";
import { matchCommentRule, parseInstagramEvents, type CommentRule } from "./logic";

describe("parseInstagramEvents", () => {
  it("parses a DM", () => {
    const events = parseInstagramEvents({
      object: "instagram",
      entry: [
        {
          id: "IG1",
          messaging: [
            {
              sender: { id: "IGSID9" },
              recipient: { id: "IG1" },
              timestamp: 1766700000000,
              message: { mid: "m_1", text: "Dam koto?" },
            },
          ],
        },
      ],
    });
    expect(events).toEqual([
      {
        kind: "message",
        igAccountId: "IG1",
        igsid: "IGSID9",
        text: "Dam koto?",
        messageId: "m_1",
        timestampMs: 1766700000000,
        isEcho: false,
        source: "dm",
        storyId: null,
        attachments: [],
      },
    ]);
  });

  it("parses a story reply and a story mention", () => {
    const events = parseInstagramEvents({
      object: "instagram",
      entry: [
        {
          id: "IG1",
          messaging: [
            {
              sender: { id: "IGSID9" },
              timestamp: 1766700000000,
              message: {
                mid: "m_2",
                text: "Eta chai",
                reply_to: { story: { id: "STORY1", url: "https://x" } },
              },
            },
            {
              sender: { id: "IGSID8" },
              timestamp: 1766700001000,
              message: {
                mid: "m_3",
                attachments: [
                  { type: "story_mention", payload: { url: "https://y" } },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(events).toMatchObject([
      { kind: "message", source: "story_reply", storyId: "STORY1" },
      { kind: "message", source: "story_mention", storyId: "https://y" },
    ]);
  });

  it("parses a Reel comment with username and media id", () => {
    const events = parseInstagramEvents({
      object: "instagram",
      entry: [
        {
          id: "IG1",
          changes: [
            {
              field: "comments",
              value: {
                id: "C1",
                text: "offer",
                from: { id: "IGSID9", username: "sakib" },
                media: { id: "MEDIA1", media_product_type: "REELS" },
              },
            },
          ],
        },
      ],
    });
    expect(events).toEqual([
      {
        kind: "comment",
        igAccountId: "IG1",
        mediaId: "MEDIA1",
        commentId: "C1",
        commenterId: "IGSID9",
        commenterUsername: "sakib",
        text: "offer",
        parentId: null,
      },
    ]);
  });

  it("ignores own comments and marks echoes", () => {
    const events = parseInstagramEvents({
      object: "instagram",
      entry: [
        {
          id: "IG1",
          messaging: [
            {
              sender: { id: "IG1" },
              message: { mid: "m_4", text: "auto", is_echo: true },
            },
          ],
          changes: [
            {
              field: "comments",
              value: {
                id: "C2",
                text: "offer",
                from: { id: "IG1", username: "miyardokan" },
                media: { id: "MEDIA1" },
              },
            },
          ],
        },
      ],
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "message", isEcho: true });
  });

  it("parses a mention and rejects non-instagram payloads", () => {
    expect(
      parseInstagramEvents({
        object: "instagram",
        entry: [
          {
            id: "IG1",
            changes: [
              { field: "mentions", value: { media_id: "M9", comment_id: "C9" } },
            ],
          },
        ],
      }),
    ).toEqual([
      { kind: "mention", igAccountId: "IG1", mediaId: "M9", commentId: "C9" },
    ]);
    expect(parseInstagramEvents(null)).toEqual([]);
    expect(parseInstagramEvents({ object: "page", entry: [] })).toEqual([]);
  });
});

describe("matchCommentRule (shared with Facebook)", () => {
  const rules: CommentRule[] = [
    {
      id: "r1",
      keyword: "offer",
      post_id: "MEDIA1",
      dm_reply_text: "Reel offer DM",
      public_reply_text: null,
      enabled: true,
    },
    {
      id: "r2",
      keyword: "offer",
      post_id: null,
      dm_reply_text: "Any post DM",
      public_reply_text: null,
      enabled: true,
    },
  ];
  it("media-specific keyword wins (different keyword per Reel)", () => {
    expect(matchCommentRule(rules, "Offer please", "MEDIA1")?.id).toBe("r1");
    expect(matchCommentRule(rules, "offer", "OTHER")?.id).toBe("r2");
    expect(matchCommentRule(rules, "nice video", "MEDIA1")).toBeNull();
  });
});
