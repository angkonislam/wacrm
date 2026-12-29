// [CUSTOM — Angkon's fork] Attachments logic tests.
import { describe, expect, it } from "vitest";
import {
  attachmentPreview,
  coerceAttachments,
  isMissingAttachmentsColumn,
  isAllowedMime,
  metaAttachmentType,
  normalizeMime,
  parseMetaAttachments,
  sanitizeClientAttachments,
} from "./logic";

const ACCOUNT = "123e4567-e89b-12d3-a456-426614174000";

describe("sanitizeClientAttachments", () => {
  it("accepts own chat-media proxy urls", () => {
    const out = sanitizeClientAttachments([
      {
        name: "photo.jpg",
        mime: "image/jpeg",
        size: 1234,
        url: `/api/media/chat-media/account-${ACCOUNT}/1-photo.jpg`,
      },
    ]);
    expect(out).toHaveLength(1);
    expect(out?.[0].kind).toBe("image");
  });
  it("rejects external urls, bad mime, oversize, too many", () => {
    expect(
      sanitizeClientAttachments([
        { name: "x.jpg", mime: "image/jpeg", url: "https://evil.example/x.jpg" },
      ]),
    ).toBeNull();
    expect(
      sanitizeClientAttachments([
        {
          name: "x.exe",
          mime: "application/x-msdownload",
          url: `/api/media/chat-media/account-${ACCOUNT}/x.exe`,
        },
      ]),
    ).toBeNull();
    expect(
      sanitizeClientAttachments([
        {
          name: "big.pdf",
          mime: "application/pdf",
          size: 11 * 1024 * 1024,
          url: `/api/media/chat-media/account-${ACCOUNT}/big.pdf`,
        },
      ]),
    ).toBeNull();
    expect(sanitizeClientAttachments(Array(6).fill({}))).toBeNull();
    expect(sanitizeClientAttachments(undefined)).toEqual([]);
  });
});

describe("parseMetaAttachments", () => {
  it("parses image/file, skips story_mention", () => {
    const out = parseMetaAttachments({
      attachments: [
        { type: "image", payload: { url: "https://cdn.example/a.jpg?x=1" } },
        { type: "file", payload: { url: "https://cdn.example/price.pdf" } },
        { type: "story_mention", payload: { url: "https://cdn.example/s" } },
      ],
    });
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ kind: "image", name: "a.jpg" });
    expect(out[1]).toMatchObject({ kind: "file", name: "price.pdf" });
  });
  it("empty for text-only", () => {
    expect(parseMetaAttachments({ text: "hi" })).toEqual([]);
    expect(parseMetaAttachments(null)).toEqual([]);
  });
});

describe("preview + coerce", () => {
  it("media-only preview", () => {
    expect(
      attachmentPreview(null, [
        { name: "a.jpg", mime: "image/jpeg", size: 1, url: "/x", kind: "image" },
      ]),
    ).toBe("📷 Photo");
    expect(attachmentPreview("hello", [])).toBe("hello");
  });
  it("coerces db jsonb, drops junk", () => {
    expect(coerceAttachments([{ name: "a.pdf", mime: "application/pdf", url: null }]))
      .toHaveLength(1);
    expect(coerceAttachments("nope")).toEqual([]);
    expect(coerceAttachments([{}])).toEqual([]);
  });
});

describe("isMissingAttachmentsColumn", () => {
  it("detects pending migration 098 errors only", () => {
    expect(isMissingAttachmentsColumn({message:"column channel_messages.attachments does not exist",code:"42703"})).toBe(true);
    expect(isMissingAttachmentsColumn({message:"Could not find the 'attachments' column in the schema cache",code:"PGRST204"})).toBe(true);
    expect(isMissingAttachmentsColumn({message:"duplicate key value",code:"23505"})).toBe(false);
    expect(isMissingAttachmentsColumn(null)).toBe(false);
  });
});

describe("voice audio mimes", () => {
  it("allows FB/IG voice + browser mic formats", () => {
    for (const m of ["audio/aac","audio/x-m4a","audio/webm","audio/amr","audio/wav","audio/webm;codecs=opus"])
      expect(isAllowedMime(m)).toBe(true);
  });
  it("normalizes codec params and m4a alias", () => {
    expect(normalizeMime("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(normalizeMime("audio/x-m4a")).toBe("audio/mp4");
  });
  it("accepts staged voice attachment", () => {
    const out = sanitizeClientAttachments([{name:"voice.webm",mime:"audio/webm;codecs=opus",size:999,url:`/api/media/chat-media/account-${ACCOUNT}/1-voice.webm`}]);
    expect(out?.[0]).toMatchObject({mime:"audio/webm",kind:"audio"});
  });
});

describe("metaAttachmentType", () => {
  const att = (mime: string, kind: "audio" | "image") =>
    ({ name: "f", mime, size: 1, url: "/x", kind }) as const;
  it("sends WebM voice as file (Meta audio rejects webm)", () => {
    expect(metaAttachmentType(att("audio/webm", "audio"))).toBe("file");
    expect(metaAttachmentType(att("audio/webm;codecs=opus", "audio"))).toBe("file");
  });
  it("keeps accepted audio and other kinds as-is", () => {
    expect(metaAttachmentType(att("audio/mpeg", "audio"))).toBe("audio");
    expect(metaAttachmentType(att("audio/mp4", "audio"))).toBe("audio");
    expect(metaAttachmentType(att("image/jpeg", "image"))).toBe("image");
  });
});
