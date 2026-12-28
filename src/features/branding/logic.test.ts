// [CUSTOM — Angkon's fork]
import { describe, expect, it } from "vitest";
import {
  DEFAULT_BRAND_LOGO,
  DEFAULT_BRAND_NAME,
  MAX_LOGO_BYTES,
  isMissingBrandingColumns,
  resolveBranding,
  validateBrandingInput,
  validateLogo,
} from "./logic";

const pngDataUrl = (bytes: number) =>
  `data:image/png;base64,${Buffer.alloc(bytes).toString("base64")}`;

describe("branding logic", () => {
  it("falls back to shipped defaults when empty", () => {
    expect(resolveBranding(null)).toEqual({
      name: DEFAULT_BRAND_NAME,
      logo: DEFAULT_BRAND_LOGO,
    });
    expect(resolveBranding({ name: "  ", logo: "" }).name).toBe(
      DEFAULT_BRAND_NAME,
    );
  });

  it("uses custom name and logo when set", () => {
    expect(
      resolveBranding({ name: " Rahim Store ", logo: "https://x.co/l.png" }),
    ).toEqual({ name: "Rahim Store", logo: "https://x.co/l.png" });
  });

  it("accepts empty (reset), https URL and small data URLs", () => {
    expect(validateLogo("")).toBeNull();
    expect(validateLogo("https://example.com/logo.svg")).toBeNull();
    expect(validateLogo(pngDataUrl(1024))).toBeNull();
  });

  it("rejects http URLs, wrong types and oversized logos", () => {
    expect(validateLogo("http://example.com/logo.png")).toBe("invalid");
    expect(validateLogo("data:text/html;base64,PHNjcmlwdD4=")).toBe(
      "invalid",
    );
    expect(validateLogo(pngDataUrl(MAX_LOGO_BYTES + 1))).toBe("too-large");
  });

  it("rejects SVG with script or event handlers", () => {
    const bad = `data:image/svg+xml;base64,${Buffer.from(
      '<svg onload="alert(1)"></svg>',
    ).toString("base64")}`;
    expect(validateLogo(bad)).toBe("invalid");
    const good = `data:image/svg+xml;base64,${Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="8" height="8"/></svg>',
    ).toString("base64")}`;
    expect(validateLogo(good)).toBeNull();
  });

  it("validates whole input and trims", () => {
    expect(
      validateBrandingInput({ name: "  Acme  ", logo: "" }),
    ).toEqual({ ok: true, value: { name: "Acme", logo: "" } });
    expect(validateBrandingInput({ name: "x".repeat(81) }).ok).toBe(false);
    expect(validateBrandingInput({ logo: "nope" })).toEqual({
      ok: false,
      error: "logo-invalid",
    });
  });

  it("detects pre-migration errors", () => {
    expect(
      isMissingBrandingColumns({
        code: "42703",
        message: "column accounts.brand_name does not exist",
      }),
    ).toBe(true);
    expect(isMissingBrandingColumns({ code: "23505", message: "dup" })).toBe(
      false,
    );
    expect(isMissingBrandingColumns(null)).toBe(false);
  });
});
