// [CUSTOM — Angkon's fork] Meta profile logic tests.
import { describe, expect, it } from "vitest";
import {
  formatGraphError,
  isWithinPrivateReplyWindow,
  parseMetaProfile,
  profileFields,
  replyRoute,
} from "./logic";

describe("parseMetaProfile", () => {
  it("joins FB first+last name and avatar", () => {
    expect(
      parseMetaProfile("facebook", {
        first_name: "Angkon",
        last_name: "Islam",
        profile_pic: "https://example.com/a.jpg",
      }),
    ).toEqual({
      name: "Angkon Islam",
      username: null,
      avatarUrl: "https://example.com/a.jpg",
    });
  });

  it("uses IG name + username", () => {
    expect(
      parseMetaProfile("instagram", {
        name: "Miya R",
        username: "miyardokan_",
        profile_pic: "https://example.com/b.jpg",
      }),
    ).toEqual({
      name: "Miya R",
      username: "miyardokan_",
      avatarUrl: "https://example.com/b.jpg",
    });
  });

  it("falls back to @username when IG name missing", () => {
    expect(parseMetaProfile("instagram", { username: "sakib" }).name).toBe(
      "@sakib",
    );
  });

  it("error payloads and junk parse to all-null", () => {
    const empty = { name: null, username: null, avatarUrl: null };
    expect(parseMetaProfile("facebook", { error: { message: "x" } })).toEqual(empty);
    expect(parseMetaProfile("instagram", null)).toEqual(empty);
    expect(parseMetaProfile("facebook", "nope")).toEqual(empty);
  });

  it("requests the right fields per channel", () => {
    expect(profileFields("facebook")).toContain("first_name");
    expect(profileFields("instagram")).toContain("username");
  });
});

describe("replyRoute", () => {
  it("DM threads reply as DM", () => {
    expect(replyRoute({ sourceKind: "dm", latestCommentId: null, hasAttachments: true }))
      .toEqual({ kind: "dm" });
    expect(replyRoute({ sourceKind: null, latestCommentId: null, hasAttachments: false }))
      .toEqual({ kind: "dm" });
  });

  it("comment threads reply via private reply", () => {
    expect(
      replyRoute({ sourceKind: "comment", latestCommentId: "c1", hasAttachments: false }),
    ).toEqual({ kind: "comment_private_reply", commentId: "c1" });
  });

  it("comment thread attachments are blocked with a reason", () => {
    const route = replyRoute({
      sourceKind: "comment",
      latestCommentId: "c1",
      hasAttachments: true,
    });
    expect(route.kind).toBe("blocked");
  });

  it("comment thread without a comment id is blocked", () => {
    expect(
      replyRoute({ sourceKind: "comment", latestCommentId: null, hasAttachments: false }).kind,
    ).toBe("blocked");
  });
});

describe("isWithinPrivateReplyWindow", () => {
  const now = new Date("2026-12-30T00:00:00Z");
  it("6 days old is inside, 8 days is outside", () => {
    expect(isWithinPrivateReplyWindow("2026-12-24T00:00:00Z", now)).toBe(true);
    expect(isWithinPrivateReplyWindow("2026-12-22T00:00:00Z", now)).toBe(false);
    expect(isWithinPrivateReplyWindow(null, now)).toBe(false);
  });
});

describe("formatGraphError", () => {
  it("keeps code/subcode with the message", () => {
    expect(
      formatGraphError({ message: "No permission", code: 10, error_subcode: 2018278 }),
    ).toBe("(#10/2018278) No permission");
    expect(formatGraphError(null, 500)).toBe("Graph API 500");
  });
});
