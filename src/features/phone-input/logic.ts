// [CUSTOM — Angkon's fork] Phone input with auto country code
// (2026-12-29). People type only their local number
// (012-3456789 in Malaysia, 01712345678 in Bangladesh); the
// country selector / detected country supplies the dial code
// and everything is stored E.164-style (+60123456789).
// Pure logic, no DB/network — unit-tested in logic.test.ts.

import { PHONE_COUNTRIES } from "@/lib/contacts/phone-country";

/** Malaysia first (shop customers), Bangladesh second (owner). */
export const PINNED_CALLING_CODES = ["60", "880"] as const;
export const DEFAULT_CALLING_CODE = "60";

/** Countries whose national numbers keep the leading 0 in
 *  international format (Italy) — never strip their trunk 0. */
const KEEP_TRUNK_ZERO = new Set(["39"]);

export interface PhoneCountryChoice {
  callingCode: string;
  region: string;
  flag: string;
}

/** Real flag image (flag emoji show as letters on Windows). */
export function flagImageUrl(region: string, width: 40 | 80 = 40): string {
  return `https://flagcdn.com/w${width}/${region.toLowerCase()}.png`;
}

export function flagForRegion(region: string): string {
  if (!/^[A-Z]{2}$/.test(region)) return "🌐";
  return String.fromCodePoint(
    ...[...region].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65),
  );
}

/** Selector choices: MY + BD pinned, then the rest by dial code. */
export function phoneCountryChoices(): PhoneCountryChoice[] {
  const all = PHONE_COUNTRIES.map((c) => ({
    callingCode: c.callingCode,
    region: c.regions[0],
    flag: flagForRegion(c.regions[0]),
  }));
  const pinned = PINNED_CALLING_CODES.map((code) =>
    all.find((c) => c.callingCode === code),
  ).filter((c): c is PhoneCountryChoice => Boolean(c));
  const rest = all
    .filter((c) => !PINNED_CALLING_CODES.includes(c.callingCode as never))
    .sort((a, b) => Number(a.callingCode) - Number(b.callingCode));
  return [...pinned, ...rest];
}

/** Dial code for an ISO region (e.g. Cloudflare cf-ipcountry). */
export function callingCodeForRegion(
  region: string | null | undefined,
): string | null {
  if (!region) return null;
  const upper = region.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper) || upper === "XX" || upper === "T1") {
    return null;
  }
  return (
    PHONE_COUNTRIES.find((c) => c.regions.includes(upper))?.callingCode ??
    null
  );
}

function isKnownCallingCode(code: string): boolean {
  return PHONE_COUNTRIES.some((c) => c.callingCode === code);
}

/** Longest known dial code prefixing `digits`, or null. */
function matchCallingCode(digits: string): string | null {
  for (const len of [3, 2, 1]) {
    const prefix = digits.slice(0, len);
    if (isKnownCallingCode(prefix)) return prefix;
  }
  return null;
}

function stripTrunkZero(digits: string, callingCode: string): string {
  if (KEEP_TRUNK_ZERO.has(callingCode)) return digits;
  const rest = digits.slice(callingCode.length);
  return rest.startsWith("0") ? callingCode + rest.slice(1) : digits;
}

function validE164Digits(digits: string): boolean {
  return /^[1-9]\d{7,14}$/.test(digits);
}

/**
 * Normalize a typed number to E.164 (+<code><number>) using the
 * selected/detected calling code for local numbers.
 *
 * - Local:      "012-345 6789" + 60  -> "+60123456789"
 *               "01712345678"  + 880 -> "+8801712345678"
 * - Typed code: "+8801712345678", "8801712345678", "0088017…",
 *               "+60 12-345 6789" all stay single-prefixed.
 * - Trunk zero after a typed code ("+880017…") is dropped.
 * Returns null when the result is not a plausible number.
 */
export function normalizeWithCountry(
  raw: string | null | undefined,
  callingCode: string | null | undefined,
): string | null {
  if (!raw) return null;
  const selected =
    callingCode && isKnownCallingCode(callingCode)
      ? callingCode
      : DEFAULT_CALLING_CODE;
  const compact = raw.trim().replace(/[\s().-]/g, "");
  if (!compact) return null;

  // Explicit international: +… or 00…
  if (compact.startsWith("+") || compact.startsWith("00")) {
    const digits = compact.replace(/^\+/, "").replace(/^00/, "");
    if (!/^\d+$/.test(digits)) return null;
    const code = matchCallingCode(digits) ?? selected;
    const cleaned = digits.startsWith(code)
      ? stripTrunkZero(digits, code)
      : digits;
    return validE164Digits(cleaned) ? `+${cleaned}` : null;
  }

  if (!/^\d+$/.test(compact)) return null;
  const digits = compact;

  // Already carries the selected code without '+' ("88017…",
  // "6012…") — only when long enough to be international, so a
  // short local number starting with those digits still works.
  if (
    digits.startsWith(selected) &&
    digits.length >= selected.length + 7 &&
    !digits.startsWith("0")
  ) {
    const cleaned = stripTrunkZero(digits, selected);
    return validE164Digits(cleaned) ? `+${cleaned}` : null;
  }

  // Local number: drop trunk 0, prepend selected code.
  const local = digits.replace(/^0+/, "");
  if (local.length < 6) return null;
  const full = selected + local;
  return validE164Digits(full) ? `+${full}` : null;
}

/**
 * Split a stored number into selector code + local part for
 * editing. Stored "+60123456789" -> { code "60", local
 * "123456789" }; a bare local number keeps the default code.
 */
export function splitPhone(
  value: string | null | undefined,
  defaultCallingCode: string = DEFAULT_CALLING_CODE,
): { callingCode: string; local: string } {
  const raw = (value ?? "").trim();
  if (!raw) return { callingCode: defaultCallingCode, local: "" };
  const digits = raw.replace(/\D/g, "").replace(/^00/, "");
  const explicit = raw.startsWith("+") || raw.startsWith("00");
  const code = explicit ? matchCallingCode(digits) : null;
  if (code && digits.length > code.length + 5) {
    return { callingCode: code, local: digits.slice(code.length) };
  }
  if (!explicit && digits.startsWith("0")) {
    return { callingCode: defaultCallingCode, local: digits };
  }
  // Digits-only stored form (Meta/Woo): treat a known-code
  // prefix as international when the remainder looks national.
  const bareCode = matchCallingCode(digits);
  if (bareCode && digits.length >= bareCode.length + 7) {
    return { callingCode: bareCode, local: digits.slice(bareCode.length) };
  }
  return { callingCode: defaultCallingCode, local: raw };
}
