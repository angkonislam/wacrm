// [CUSTOM — Angkon's fork] Opt-in/Opt-out (roadmap #6) unit tests.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  countOptInStatuses,
  filterBroadcastAudience,
  isMarketingTemplateCategory,
  isMissingOptInColumn,
  normalizeOptInStatus,
  optInTransition,
  parseCsvOptInValue,
  parseOptKeyword,
  shouldExcludeFromBroadcast,
} from "./logic";
import { applyOptKeyword } from "./keyword";

const optedOut = { marketing_opt_in: "opted_out" };
const optedIn = { marketing_opt_in: "opted_in" };
const unknown = { marketing_opt_in: "unknown" };

describe("marketing template category", () => {
  it("treats Marketing and unknown/missing as marketing (safe side)", () => {
    expect(isMarketingTemplateCategory("Marketing")).toBe(true);
    expect(isMarketingTemplateCategory("MARKETING")).toBe(true);
    expect(isMarketingTemplateCategory(undefined)).toBe(true);
    expect(isMarketingTemplateCategory(null)).toBe(true);
    expect(isMarketingTemplateCategory("")).toBe(true);
  });

  it("utility/authentication are not marketing", () => {
    expect(isMarketingTemplateCategory("Utility")).toBe(false);
    expect(isMarketingTemplateCategory("Authentication")).toBe(false);
  });
});

describe("broadcast exclusion (hard rule)", () => {
  it("excludes opted-out from marketing, keeps opted-in + unknown", () => {
    const { included, excludedOptedOut } = filterBroadcastAudience(
      [optedIn, optedOut, unknown, {}],
      "Marketing",
    );
    expect(included).toHaveLength(3);
    expect(excludedOptedOut).toBe(1);
    expect(included).not.toContain(optedOut);
  });

  it("excludes opted-out even when category is unknown/missing", () => {
    expect(shouldExcludeFromBroadcast(optedOut)).toBe(true);
    expect(shouldExcludeFromBroadcast(optedOut, undefined)).toBe(true);
  });

  it("does not block utility/authentication templates", () => {
    expect(shouldExcludeFromBroadcast(optedOut, "Utility")).toBe(false);
    expect(shouldExcludeFromBroadcast(optedOut, "Authentication")).toBe(false);
    const { included, excludedOptedOut } = filterBroadcastAudience(
      [optedOut],
      "Utility",
    );
    expect(included).toHaveLength(1);
    expect(excludedOptedOut).toBe(0);
  });

  it("pre-merge rows without the column read as unknown, not excluded", () => {
    expect(normalizeOptInStatus(undefined)).toBe("unknown");
    expect(normalizeOptInStatus(null)).toBe("unknown");
    expect(normalizeOptInStatus("garbage")).toBe("unknown");
    expect(shouldExcludeFromBroadcast({}, "Marketing")).toBe(false);
  });
});

describe("keyword parsing", () => {
  it("parses English opt-out keywords, case/whitespace/punctuation", () => {
    expect(parseOptKeyword("STOP")).toBe("opt_out");
    expect(parseOptKeyword(" stop ")).toBe("opt_out");
    expect(parseOptKeyword("Stop.")).toBe("opt_out");
    expect(parseOptKeyword("UNSUBSCRIBE")).toBe("opt_out");
    expect(parseOptKeyword("opt   out")).toBe("opt_out");
  });

  it("parses Bangla opt-out keywords", () => {
    expect(parseOptKeyword("বন্ধ")).toBe("opt_out");
    expect(parseOptKeyword(" বন্ধ। ")).toBe("opt_out");
    expect(parseOptKeyword("বন্ধ করুন")).toBe("opt_out");
  });

  it("parses re-opt-in keywords EN + BN", () => {
    expect(parseOptKeyword("START")).toBe("opt_in");
    expect(parseOptKeyword("yes")).toBe("opt_in");
    expect(parseOptKeyword(" Yes! ")).toBe("opt_in");
    expect(parseOptKeyword("হ্যাঁ")).toBe("opt_in");
    expect(parseOptKeyword("হ্যা")).toBe("opt_in");
  });

  it("whole-message only: sentences do not trigger", () => {
    expect(parseOptKeyword("please stop sending offers")).toBeNull();
    expect(parseOptKeyword("yes please send the price")).toBeNull();
    expect(parseOptKeyword("আমার অর্ডার বন্ধ হয়ে গেছে")).toBeNull();
    expect(parseOptKeyword("")).toBeNull();
    expect(parseOptKeyword(null)).toBeNull();
    expect(parseOptKeyword(undefined)).toBeNull();
  });
});

describe("status transitions", () => {
  const now = new Date("2026-12-26T10:00:00.000Z");

  it("unknown -> opted_out by keyword stamps time + reason", () => {
    expect(optInTransition("unknown", "opt_out", "keyword", now, "keyword")).toEqual({
      marketing_opt_in: "opted_out",
      opt_out_at: "2026-12-26T10:00:00.000Z",
      opt_out_reason: "keyword",
    });
  });

  it("opted_out -> opted_in by keyword stamps source, clears reason", () => {
    expect(optInTransition("opted_out", "opt_in", "keyword", now)).toEqual({
      marketing_opt_in: "opted_in",
      opt_in_at: "2026-12-26T10:00:00.000Z",
      opt_in_source: "keyword",
      opt_out_reason: null,
    });
  });

  it("manual/order sources are recorded", () => {
    expect(optInTransition("unknown", "opt_in", "order", now)?.opt_in_source).toBe("order");
    expect(optInTransition("opted_in", "opt_out", "manual", now)?.opt_out_reason).toBe("manual");
  });

  it("no-op when already in target status (repeated STOP/START)", () => {
    expect(optInTransition("opted_out", "opt_out", "keyword", now)).toBeNull();
    expect(optInTransition("opted_in", "opt_in", "keyword", now)).toBeNull();
  });
});

describe("counts + CSV values", () => {
  it("counts statuses", () => {
    expect(countOptInStatuses([optedIn, optedIn, optedOut, unknown, {}])).toEqual({
      total: 5,
      optedIn: 2,
      optedOut: 1,
      unknown: 2,
    });
  });

  it("parses CSV opt-in cells, never guesses consent", () => {
    expect(parseCsvOptInValue("yes")).toBe("opted_in");
    expect(parseCsvOptInValue(" TRUE ")).toBe("opted_in");
    expect(parseCsvOptInValue("হ্যাঁ")).toBe("opted_in");
    expect(parseCsvOptInValue("no")).toBe("opted_out");
    expect(parseCsvOptInValue("opted_out")).toBe("opted_out");
    expect(parseCsvOptInValue("")).toBe("unknown");
    expect(parseCsvOptInValue("maybe")).toBe("unknown");
    expect(parseCsvOptInValue(undefined)).toBe("unknown");
  });
});

describe("pre-merge guard", () => {
  it("recognises missing-column errors only", () => {
    expect(isMissingOptInColumn({ code: "42703", message: "x" })).toBe(true);
    expect(
      isMissingOptInColumn({
        message: "column contacts.marketing_opt_in does not exist",
      }),
    ).toBe(true);
    expect(isMissingOptInColumn({ message: "permission denied" })).toBe(false);
    expect(isMissingOptInColumn(null)).toBe(false);
  });
});

describe("applyOptKeyword (webhook hook)", () => {
  function fakeDb(current: string) {
    const updates: Record<string, unknown>[] = [];
    const db = {
      from() {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: { marketing_opt_in: current },
                error: null,
              }),
            }),
          }),
          update: (patch: Record<string, unknown>) => ({
            eq: async () => {
              updates.push(patch);
              return { error: null };
            },
          }),
        };
      },
    } as unknown as SupabaseClient;
    return { db, updates };
  }

  it("STOP opts the contact out with source keyword", async () => {
    const { db, updates } = fakeDb("opted_in");
    await expect(applyOptKeyword(db, "c1", "STOP")).resolves.toBe("opt_out");
    expect(updates).toHaveLength(1);
    expect(updates[0].marketing_opt_in).toBe("opted_out");
    expect(updates[0].opt_out_reason).toBe("keyword");
  });

  it("হ্যাঁ re-opts an opted-out contact in", async () => {
    const { db, updates } = fakeDb("opted_out");
    await expect(applyOptKeyword(db, "c1", "হ্যাঁ")).resolves.toBe("opt_in");
    expect(updates[0].marketing_opt_in).toBe("opted_in");
    expect(updates[0].opt_in_source).toBe("keyword");
  });

  it("ordinary messages and repeats write nothing", async () => {
    const { db, updates } = fakeDb("opted_out");
    await expect(applyOptKeyword(db, "c1", "price koto?")).resolves.toBeNull();
    await expect(applyOptKeyword(db, "c1", "STOP")).resolves.toBeNull();
    expect(updates).toHaveLength(0);
  });
});
