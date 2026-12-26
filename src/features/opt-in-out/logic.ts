// [CUSTOM — Angkon's fork] Opt-in/Opt-out (roadmap #6): pure logic.
// See src/features/opt-in-out/README.md.
//
// Hard rule: a contact who opted out is NEVER included in a marketing
// broadcast — not via "all contacts", tags, custom field, CSV, or the
// manual-select picker. Utility/Authentication templates (order
// updates, OTPs) are not marketing, so they are not blocked; normal
// service replies inside the 24-hour window are untouched entirely
// (this feature only gates the broadcast audience).

export type MarketingOptInStatus = "unknown" | "opted_in" | "opted_out";

export type OptInSource =
  | "manual"
  | "import"
  | "keyword"
  | "order"
  | "website";

export const OPT_IN_SOURCES: readonly OptInSource[] = [
  "manual",
  "import",
  "keyword",
  "order",
  "website",
];

/** The opt-in columns on `contacts` (migration 079). All optional so
 *  pre-merge rows (column not applied yet) read as `unknown`. */
export interface ContactOptInFields {
  marketing_opt_in?: string | null;
  opt_in_at?: string | null;
  opt_out_at?: string | null;
  opt_in_source?: string | null;
  opt_out_reason?: string | null;
}

export function normalizeOptInStatus(
  value: string | null | undefined,
): MarketingOptInStatus {
  return value === "opted_in" || value === "opted_out" ? value : "unknown";
}

export function contactOptInStatus(
  contact: ContactOptInFields | null | undefined,
): MarketingOptInStatus {
  return normalizeOptInStatus(contact?.marketing_opt_in);
}

export function isOptedOut(
  contact: ContactOptInFields | null | undefined,
): boolean {
  return contactOptInStatus(contact) === "opted_out";
}

/**
 * Is this template category marketing? Meta categories are Marketing /
 * Utility / Authentication. Unknown/missing category is treated as
 * MARKETING (safe side: opt-outs are excluded) — only an explicit
 * Utility or Authentication template bypasses the opt-out exclusion.
 */
export function isMarketingTemplateCategory(
  category: string | null | undefined,
): boolean {
  const c = (category ?? "").trim().toLowerCase();
  return c !== "utility" && c !== "authentication";
}

export function shouldExcludeFromBroadcast(
  contact: ContactOptInFields,
  templateCategory?: string | null,
): boolean {
  return isMarketingTemplateCategory(templateCategory) && isOptedOut(contact);
}

/** Split a resolved audience into who may receive a marketing
 *  broadcast and how many opted-out contacts were held back. */
export function filterBroadcastAudience<T extends ContactOptInFields>(
  contacts: readonly T[],
  templateCategory?: string | null,
): { included: T[]; excludedOptedOut: number } {
  const included: T[] = [];
  let excludedOptedOut = 0;
  for (const contact of contacts) {
    if (shouldExcludeFromBroadcast(contact, templateCategory)) {
      excludedOptedOut++;
    } else {
      included.push(contact);
    }
  }
  return { included, excludedOptedOut };
}

export interface OptInCounts {
  total: number;
  optedIn: number;
  optedOut: number;
  unknown: number;
}

export function countOptInStatuses(
  contacts: readonly ContactOptInFields[],
): OptInCounts {
  const counts: OptInCounts = {
    total: contacts.length,
    optedIn: 0,
    optedOut: 0,
    unknown: 0,
  };
  for (const contact of contacts) {
    const status = contactOptInStatus(contact);
    if (status === "opted_in") counts.optedIn++;
    else if (status === "opted_out") counts.optedOut++;
    else counts.unknown++;
  }
  return counts;
}

// ---------------------------------------------------------------
// Keyword handling (incoming WhatsApp text)
// ---------------------------------------------------------------

export type OptKeywordAction = "opt_out" | "opt_in";

const OPT_OUT_KEYWORDS = new Set([
  "stop",
  "unsubscribe",
  "opt out",
  "opt-out",
  "বন্ধ",
  "বন্ধ করুন",
  "আর পাঠাবেন না",
]);

const OPT_IN_KEYWORDS = new Set([
  "start",
  "yes",
  "opt in",
  "opt-in",
  "হ্যাঁ",
  "হ্যা",
  "চালু",
  "চালু করুন",
]);

/**
 * Parse an incoming message as an opt-out / re-opt-in keyword.
 * WHOLE-message match only (after trimming, collapsing whitespace and
 * stripping trailing punctuation): "please stop sending offers" does
 * NOT opt anyone out, and a "yes" buried in a sentence does not opt
 * anyone in. Returns null for ordinary messages.
 */
export function parseOptKeyword(
  text: string | null | undefined,
): OptKeywordAction | null {
  if (!text) return null;
  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!,।]+$/u, "")
    .trim();
  if (!normalized) return null;
  if (OPT_OUT_KEYWORDS.has(normalized)) return "opt_out";
  if (OPT_IN_KEYWORDS.has(normalized)) return "opt_in";
  return null;
}

// ---------------------------------------------------------------
// Status transitions
// ---------------------------------------------------------------

export interface OptInPatch {
  marketing_opt_in: MarketingOptInStatus;
  opt_in_at?: string;
  opt_out_at?: string;
  opt_in_source?: OptInSource;
  opt_out_reason?: string | null;
}

/**
 * Build the contacts UPDATE patch for a status change, or null when
 * the contact is already in the target status (no-op, so a repeated
 * STOP/START keyword writes nothing). Opting back in clears the
 * opt-out reason but keeps opt_out_at as history; opting out keeps
 * the original opt_in_source/at as provenance.
 */
export function optInTransition(
  current: MarketingOptInStatus,
  action: OptKeywordAction,
  source: OptInSource,
  now: Date = new Date(),
  reason?: string,
): OptInPatch | null {
  const target: MarketingOptInStatus =
    action === "opt_in" ? "opted_in" : "opted_out";
  if (current === target) return null;
  const at = now.toISOString();
  if (action === "opt_in") {
    return {
      marketing_opt_in: "opted_in",
      opt_in_at: at,
      opt_in_source: source,
      opt_out_reason: null,
    };
  }
  return {
    marketing_opt_in: "opted_out",
    opt_out_at: at,
    opt_out_reason: reason?.trim() || source,
  };
}

// ---------------------------------------------------------------
// CSV import values
// ---------------------------------------------------------------

const CSV_OPTED_IN = new Set([
  "yes",
  "y",
  "true",
  "1",
  "opted_in",
  "opt-in",
  "opt in",
  "optin",
  "subscribed",
  "হ্যাঁ",
  "হ্যা",
]);

const CSV_OPTED_OUT = new Set([
  "no",
  "n",
  "false",
  "0",
  "opted_out",
  "opt-out",
  "opt out",
  "optout",
  "unsubscribed",
  "stop",
  "না",
  "বন্ধ",
]);

/** Parse a `marketing_opt_in` / `opt_in` CSV cell. Anything
 *  unrecognised (including empty) is `unknown` — never guess consent. */
export function parseCsvOptInValue(
  value: string | null | undefined,
): MarketingOptInStatus {
  const v = (value ?? "").trim().toLowerCase();
  if (CSV_OPTED_IN.has(v)) return "opted_in";
  if (CSV_OPTED_OUT.has(v)) return "opted_out";
  return "unknown";
}

// ---------------------------------------------------------------
// Pre-merge guard (migration 079 not applied yet)
// ---------------------------------------------------------------

/** True when a Supabase/PostgREST error just means migration 079 has
 *  not been applied yet (PR preview shares the live DB). Callers use
 *  this to degrade gracefully instead of erroring. */
export function isMissingOptInColumn(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42703" || e.code === "PGRST204") return true;
  const message = e.message ?? "";
  return (
    /marketing_opt_in|opt_in_at|opt_out_at|opt_in_source|opt_out_reason/.test(
      message,
    ) && /does not exist|not find|schema cache/i.test(message)
  );
}
