// [CUSTOM — Angkon's fork]
import { describe, expect, it } from "vitest";
import {
  filterCanned,
  normalizeShortcut,
  slashQuery,
  SEED_CANNED,
} from "./logic";

describe("normalizeShortcut", () => {
  it("strips slash and lowercases", () => {
    expect(normalizeShortcut("/Price")).toBe("price");
    expect(normalizeShortcut(" দাম ")).toBe("দাম");
  });
  it("rejects spaces, empty, non-string", () => {
    expect(normalizeShortcut("two words")).toBeNull();
    expect(normalizeShortcut("/")).toBeNull();
    expect(normalizeShortcut(5)).toBeNull();
  });
});

describe("slashQuery", () => {
  it("triggers at start only, until a space", () => {
    expect(slashQuery("/")).toBe("");
    expect(slashQuery("/দা")).toBe("দা");
    expect(slashQuery("/price please")).toBeNull();
    expect(slashQuery("hi /price")).toBeNull();
    expect(slashQuery("hello")).toBeNull();
  });
});

describe("filterCanned", () => {
  const items = [
    { id: "1", title: "Price", shortcut: "price", content_text: "RM45", usage_count: 2 },
    { id: "2", title: "Delivery", shortcut: "delivery", content_text: "2-3 days", usage_count: 9 },
    { id: "3", title: "COD", shortcut: null, content_text: "cash", usage_count: 0 },
  ];
  it("empty query sorts most-used first", () => {
    expect(filterCanned(items, "").map((i) => i.id)).toEqual(["2", "1", "3"]);
  });
  it("matches shortcut, title and body", () => {
    expect(filterCanned(items, "pri").map((i) => i.id)).toEqual(["1"]);
    expect(filterCanned(items, "cash").map((i) => i.id)).toEqual(["3"]);
  });
});

describe("seeds", () => {
  it("has unique valid shortcuts incl Bangla price/delivery/COD", () => {
    const shortcuts = SEED_CANNED.map((s) => s.shortcut);
    expect(new Set(shortcuts).size).toBe(shortcuts.length);
    expect(shortcuts).toContain("দাম");
    expect(shortcuts).toContain("cod");
    for (const s of SEED_CANNED) {
      expect(normalizeShortcut(s.shortcut)).toBe(s.shortcut);
      expect(s.content_text.length).toBeGreaterThan(10);
    }
  });
});
