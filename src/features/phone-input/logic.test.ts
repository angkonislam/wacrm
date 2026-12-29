// [CUSTOM — Angkon's fork] Phone country-code normalization tests.
import { describe, expect, it } from "vitest";
import {
  callingCodeForRegion,
  flagImageUrl,
  normalizeWithCountry,
  phoneCountryChoices,
  splitPhone,
} from "./logic";

describe("normalizeWithCountry", () => {
  it("Malaysia local number gets +60", () => {
    expect(normalizeWithCountry("012-345 6789", "60")).toBe("+60123456789");
    expect(normalizeWithCountry("123456789", "60")).toBe("+60123456789");
  });

  it("Bangladesh local number gets +880", () => {
    expect(normalizeWithCountry("01712345678", "880")).toBe("+8801712345678");
    expect(normalizeWithCountry("01712-345 678", "880")).toBe(
      "+8801712345678",
    );
  });

  it("typed country code is not doubled", () => {
    expect(normalizeWithCountry("+8801712345678", "880")).toBe(
      "+8801712345678",
    );
    expect(normalizeWithCountry("8801712345678", "880")).toBe(
      "+8801712345678",
    );
    expect(normalizeWithCountry("+60 12-345 6789", "60")).toBe(
      "+60123456789",
    );
    expect(normalizeWithCountry("60123456789", "60")).toBe("+60123456789");
    expect(normalizeWithCountry("008801712345678", "60")).toBe(
      "+8801712345678",
    );
  });

  it("typed code wins over the selected country", () => {
    expect(normalizeWithCountry("+8801712345678", "60")).toBe(
      "+8801712345678",
    );
  });

  it("trunk zero after a typed code is dropped", () => {
    expect(normalizeWithCountry("+88001712345678", "880")).toBe(
      "+8801712345678",
    );
    expect(normalizeWithCountry("+600123456789", "60")).toBe("+60123456789");
  });

  it("rejects too-short and non-numeric input", () => {
    expect(normalizeWithCountry("0123", "60")).toBeNull();
    expect(normalizeWithCountry("abc", "60")).toBeNull();
    expect(normalizeWithCountry("", "60")).toBeNull();
    expect(normalizeWithCountry(null, "60")).toBeNull();
  });
});

describe("callingCodeForRegion", () => {
  it("maps Cloudflare country codes", () => {
    expect(callingCodeForRegion("MY")).toBe("60");
    expect(callingCodeForRegion("bd")).toBe("880");
    expect(callingCodeForRegion("XX")).toBeNull();
    expect(callingCodeForRegion(null)).toBeNull();
  });
});

describe("splitPhone", () => {
  it("splits stored international numbers", () => {
    expect(splitPhone("+60123456789")).toEqual({
      callingCode: "60",
      local: "123456789",
    });
    expect(splitPhone("8801712345678")).toEqual({
      callingCode: "880",
      local: "1712345678",
    });
  });

  it("keeps local numbers with the default code", () => {
    expect(splitPhone("0123456789")).toEqual({
      callingCode: "60",
      local: "0123456789",
    });
    expect(splitPhone("")).toEqual({ callingCode: "60", local: "" });
  });
});

describe("phoneCountryChoices", () => {
  it("pins Malaysia and Bangladesh first with flags", () => {
    const choices = phoneCountryChoices();
    expect(choices[0]).toMatchObject({ callingCode: "60", region: "MY" });
    expect(choices[1]).toMatchObject({ callingCode: "880", region: "BD" });
    expect(choices[0].flag).toBe("🇲🇾");
    expect(choices[1].flag).toBe("🇧🇩");
  });
});

describe("flagImageUrl", () => {
  it("real flag image, not emoji (Windows shows letters)", () => {
    expect(flagImageUrl("MY")).toBe("https://flagcdn.com/w40/my.png");
    expect(flagImageUrl("BD", 80)).toBe("https://flagcdn.com/w80/bd.png");
  });
  it("choices pin Malaysia then Bangladesh", () => {
    const choices = phoneCountryChoices();
    expect(choices[0]).toMatchObject({ callingCode: "60", region: "MY" });
    expect(choices[1]).toMatchObject({ callingCode: "880", region: "BD" });
  });
});
