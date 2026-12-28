// [CUSTOM — Angkon's fork]
// Company branding (customizable name + logo). The software is NOT
// hard-coded to one company: owner/admin sets the company name and
// logo in Settings → Branding, editable any time. Stored per account
// on `accounts.brand_name` / `accounts.brand_logo` (migration 096).
// Logo is a validated data URL (png/jpg/webp/svg, capped) or an
// https URL — no storage bucket, so it also renders on the
// signed-out login page and stays lightweight on shared hosting.
// Empty values fall back to the shipped defaults below.

export const DEFAULT_BRAND_NAME = "Miya'R Dokan";
export const DEFAULT_BRAND_LOGO = "/logo-icon.svg";

/** Max logo file size accepted on upload (bytes, before base64). */
export const MAX_LOGO_BYTES = 256 * 1024;
/** Max stored brand_logo length (data URL or https URL). */
export const MAX_LOGO_CHARS = 400_000;
export const MAX_BRAND_NAME_CHARS = 80;

export const LOGO_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
] as const;

export interface Branding {
  /** Display name; empty string means "use the default". */
  name: string;
  /** Data URL / https URL; empty string means "use the default". */
  logo: string;
}

export const EMPTY_BRANDING: Branding = { name: "", logo: "" };

/** Resolve stored branding to what the UI should actually show. */
export function resolveBranding(b: Partial<Branding> | null | undefined): {
  name: string;
  logo: string;
} {
  const name = typeof b?.name === "string" ? b.name.trim() : "";
  const logo = typeof b?.logo === "string" ? b.logo.trim() : "";
  return {
    name: name || DEFAULT_BRAND_NAME,
    logo: logo || DEFAULT_BRAND_LOGO,
  };
}

export type BrandingValidation =
  | { ok: true; value: Branding }
  | { ok: false; error: string };

const DATA_URL_RE =
  /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/;

/** Decoded byte size of a base64 payload (approx, padding-aware). */
export function base64Bytes(b64: string): number {
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding;
}

/**
 * Validate a logo value: empty (reset to default), an https URL, or
 * a base64 data URL of an allowed image type within the size cap.
 * SVG is only ever rendered via <img src>, where scripts do not run;
 * we still reject obvious script/event-handler payloads.
 */
export function validateLogo(logo: unknown): string | null {
  if (logo === null || logo === undefined || logo === "") return null;
  if (typeof logo !== "string") return "invalid";
  const value = logo.trim();
  if (!value) return null;
  if (value.length > MAX_LOGO_CHARS) return "too-large";
  if (value.startsWith("https://")) {
    try {
      new URL(value);
      return null;
    } catch {
      return "invalid";
    }
  }
  const m = DATA_URL_RE.exec(value);
  if (!m) return "invalid";
  if (base64Bytes(m[2]) > MAX_LOGO_BYTES) return "too-large";
  if (m[1] === "image/svg+xml") {
    let svg = "";
    try {
      svg = atob(m[2]);
    } catch {
      return "invalid";
    }
    if (/<script|on\w+\s*=|javascript:/i.test(svg)) return "invalid";
  }
  return null;
}

export function validateBrandingInput(input: {
  name?: unknown;
  logo?: unknown;
}): BrandingValidation {
  const name =
    typeof input.name === "string" ? input.name.trim() : "";
  if (name.length > MAX_BRAND_NAME_CHARS) {
    return { ok: false, error: "name-too-long" };
  }
  const logo =
    typeof input.logo === "string" ? input.logo.trim() : "";
  const logoError = validateLogo(logo);
  if (logoError) return { ok: false, error: `logo-${logoError}` };
  return { ok: true, value: { name, logo } };
}

/** True when the error means migration 096 has not applied yet. */
export function isMissingBrandingColumns(error: {
  code?: string;
  message?: string;
} | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message ?? "";
  return (
    error.code === "42703" ||
    error.code === "PGRST204" ||
    /brand_(name|logo)/.test(msg)
  );
}
