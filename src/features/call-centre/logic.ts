// [CUSTOM — Angkon's fork] Call Centre Lite.
// Pure logic + types for call logs: outcomes, click-to-call links,
// confirmation-rate / per-agent stats, callback-queue due logic,
// input validation, missing-table detection. No I/O — unit-tested
// in logic.test.ts. Schema: supabase/migrations/093_call_logs.sql.
//
// NO PBX/provider integration: staff dial from their own phone via
// tel: / wa.me links and log the outcome. See README.md for the
// future provider (Twilio/Exotel/local SIP) path.

export const CALL_OUTCOMES = [
  "confirmed",
  "no-answer",
  "busy",
  "wrong-number",
  "callback-later",
  "cancelled-by-customer",
  "other",
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export const CALL_DIRECTIONS = ["out", "in"] as const;
export type CallDirection = (typeof CALL_DIRECTIONS)[number];

export interface CallLog {
  id: string;
  account_id: string;
  contact_id: string | null;
  order_id: string | null;
  agent_id: string | null;
  agent_name: string | null;
  direction: CallDirection;
  outcome: CallOutcome;
  note: string | null;
  duration_seconds: number | null;
  recording_url: string | null;
  callback_due_at: string | null;
  callback_done_at: string | null;
  created_at: string;
  updated_at?: string;
}

/** Outcomes that normally want a follow-up callback scheduled. */
export function outcomeWantsCallback(outcome: CallOutcome): boolean {
  return outcome === "callback-later" || outcome === "no-answer" || outcome === "busy";
}

// ----------------------------------------------------------------
// Phone links
// ----------------------------------------------------------------

/**
 * Normalize a stored phone for dialling: keep a leading "+", drop
 * spaces/dashes/parentheses/dots, turn a leading "00" into "+".
 * Returns "" when there are no digits (e.g. IG/TikTok-only contacts
 * with phone ''). Local numbers without a country code (017…)
 * stay as-is — tel: dials them fine on a local SIM.
 */
export function normalizeDialPhone(raw: string | null | undefined): string {
  if (!raw) return "";
  let s = String(raw).trim().replace(/[\s\-().]/g, "");
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  const plus = s.startsWith("+");
  const digits = s.replace(/\D/g, "");
  if (!digits) return "";
  return plus ? `+${digits}` : digits;
}

/** tel: href for click-to-call, or null when there is no number. */
export function telHref(raw: string | null | undefined): string | null {
  const phone = normalizeDialPhone(raw);
  return phone ? `tel:${phone}` : null;
}

/**
 * WhatsApp link for the number (https://wa.me/<digits>). WhatsApp
 * has no public "start a call" deep link — wa.me opens the chat,
 * where staff tap the call icon. Needs the country code in the
 * stored number; a local-only number (017…) will not resolve.
 */
export function whatsappHref(raw: string | null | undefined): string | null {
  const digits = normalizeDialPhone(raw).replace(/\D/g, "");
  return digits ? `https://wa.me/${digits}` : null;
}

/** Recording links are pasted URLs only — http(s) or nothing. */
export function isValidRecordingUrl(raw: string | null | undefined): boolean {
  if (!raw || !raw.trim()) return true; // optional field
  try {
    const url = new URL(raw.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

// ----------------------------------------------------------------
// Stats: confirmation rate + per-agent counts
// ----------------------------------------------------------------

/**
 * Confirmation rate = confirmed / total calls, 0..1.
 * Returns null when there are no calls (show "—", not 0%).
 */
export function confirmationRate(
  logs: Pick<CallLog, "outcome">[],
): number | null {
  if (logs.length === 0) return null;
  const confirmed = logs.filter((l) => l.outcome === "confirmed").length;
  return confirmed / logs.length;
}

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** Logs created on the same local calendar day as `now`. */
export function logsToday<T extends Pick<CallLog, "created_at">>(
  logs: T[],
  now: Date,
): T[] {
  const start = startOfDay(now).getTime();
  const end = start + 24 * 60 * 60 * 1000;
  return logs.filter((l) => {
    const t = new Date(l.created_at).getTime();
    return t >= start && t < end;
  });
}

/** Logs created within the last `days` local calendar days incl. today. */
export function logsLastDays<T extends Pick<CallLog, "created_at">>(
  logs: T[],
  now: Date,
  days: number,
): T[] {
  const start =
    startOfDay(now).getTime() - (days - 1) * 24 * 60 * 60 * 1000;
  const end = startOfDay(now).getTime() + 24 * 60 * 60 * 1000;
  return logs.filter((l) => {
    const t = new Date(l.created_at).getTime();
    return t >= start && t < end;
  });
}

export interface AgentCallStats {
  agentId: string | null;
  agentName: string;
  todayTotal: number;
  todayConfirmed: number;
  todayRate: number | null;
  weekTotal: number;
  weekConfirmed: number;
  weekRate: number | null;
}

/**
 * Per-agent call counts + confirmation rate for today and the last
 * 7 days. Agent identity = agent_id, falling back to the snapshot
 * name for rows whose staff account was removed. Sorted by today's
 * calls desc, then 7-day calls desc.
 */
export function agentStats(logs: CallLog[], now: Date): AgentCallStats[] {
  const today = logsToday(logs, now);
  const week = logsLastDays(logs, now, 7);
  const byKey = new Map<string, AgentCallStats>();
  const keyOf = (l: CallLog) => l.agent_id ?? `name:${l.agent_name ?? ""}`;
  const ensure = (l: CallLog): AgentCallStats => {
    const key = keyOf(l);
    let row = byKey.get(key);
    if (!row) {
      row = {
        agentId: l.agent_id,
        agentName: l.agent_name ?? "",
        todayTotal: 0,
        todayConfirmed: 0,
        todayRate: null,
        weekTotal: 0,
        weekConfirmed: 0,
        weekRate: null,
      };
      byKey.set(key, row);
    }
    if (!row.agentName && l.agent_name) row.agentName = l.agent_name;
    return row;
  };
  for (const l of week) {
    const row = ensure(l);
    row.weekTotal += 1;
    if (l.outcome === "confirmed") row.weekConfirmed += 1;
  }
  for (const l of today) {
    const row = ensure(l);
    row.todayTotal += 1;
    if (l.outcome === "confirmed") row.todayConfirmed += 1;
  }
  for (const row of byKey.values()) {
    row.todayRate =
      row.todayTotal > 0 ? row.todayConfirmed / row.todayTotal : null;
    row.weekRate =
      row.weekTotal > 0 ? row.weekConfirmed / row.weekTotal : null;
  }
  return [...byKey.values()].sort(
    (a, b) => b.todayTotal - a.todayTotal || b.weekTotal - a.weekTotal,
  );
}

/** Count per outcome (all outcomes present, zero-filled). */
export function outcomeCounts(
  logs: Pick<CallLog, "outcome">[],
): Record<CallOutcome, number> {
  const counts = Object.fromEntries(
    CALL_OUTCOMES.map((o) => [o, 0]),
  ) as Record<CallOutcome, number>;
  for (const l of logs) {
    if (l.outcome in counts) counts[l.outcome] += 1;
  }
  return counts;
}

// ----------------------------------------------------------------
// Callback queue
// ----------------------------------------------------------------

/** An open callback: due time set, not yet marked done. */
export function isOpenCallback(
  log: Pick<CallLog, "callback_due_at" | "callback_done_at">,
): boolean {
  return !!log.callback_due_at && !log.callback_done_at;
}

/**
 * Callbacks due by the end of today (overdue + due today), oldest
 * due first — the work queue. Future callbacks are not due yet.
 */
export function callbacksDue<T extends CallLog>(logs: T[], now: Date): T[] {
  const endOfToday = startOfDay(now).getTime() + 24 * 60 * 60 * 1000;
  return logs
    .filter(
      (l) =>
        isOpenCallback(l) &&
        new Date(l.callback_due_at as string).getTime() < endOfToday,
    )
    .sort(
      (a, b) =>
        new Date(a.callback_due_at as string).getTime() -
        new Date(b.callback_due_at as string).getTime(),
    );
}

/** Open callbacks scheduled after today, soonest first. */
export function callbacksUpcoming<T extends CallLog>(
  logs: T[],
  now: Date,
): T[] {
  const endOfToday = startOfDay(now).getTime() + 24 * 60 * 60 * 1000;
  return logs
    .filter(
      (l) =>
        isOpenCallback(l) &&
        new Date(l.callback_due_at as string).getTime() >= endOfToday,
    )
    .sort(
      (a, b) =>
        new Date(a.callback_due_at as string).getTime() -
        new Date(b.callback_due_at as string).getTime(),
    );
}

/** True when an open callback's due time has already passed. */
export function isCallbackOverdue(
  log: Pick<CallLog, "callback_due_at" | "callback_done_at">,
  now: Date,
): boolean {
  return (
    isOpenCallback(log) &&
    new Date(log.callback_due_at as string).getTime() < now.getTime()
  );
}

/** Default callback time offered in the quick-log form: +2 hours. */
export function defaultCallbackDue(now: Date): Date {
  return new Date(now.getTime() + 2 * 60 * 60 * 1000);
}

// ----------------------------------------------------------------
// Filtering + validation + display helpers
// ----------------------------------------------------------------

export interface CallLogFilter {
  outcome?: CallOutcome | "all";
  agentId?: string | "all";
}

export function filterLogs<T extends CallLog>(
  logs: T[],
  filter: CallLogFilter,
): T[] {
  return logs.filter((l) => {
    if (filter.outcome && filter.outcome !== "all" && l.outcome !== filter.outcome)
      return false;
    if (filter.agentId && filter.agentId !== "all" && l.agent_id !== filter.agentId)
      return false;
    return true;
  });
}

export interface CallLogInput {
  outcome: CallOutcome;
  direction: CallDirection;
  note?: string;
  durationSeconds?: number | null;
  recordingUrl?: string;
  callbackDueAt?: string | null;
}

/**
 * Validate quick-log input. Returns an error code the UI maps to a
 * translated message, or null when valid.
 */
export function validateCallLogInput(
  input: CallLogInput,
): "outcome" | "direction" | "duration" | "recordingUrl" | "callbackDue" | null {
  if (!CALL_OUTCOMES.includes(input.outcome)) return "outcome";
  if (!CALL_DIRECTIONS.includes(input.direction)) return "direction";
  if (
    input.durationSeconds != null &&
    (!Number.isFinite(input.durationSeconds) || input.durationSeconds < 0)
  )
    return "duration";
  if (!isValidRecordingUrl(input.recordingUrl)) return "recordingUrl";
  if (input.callbackDueAt && Number.isNaN(new Date(input.callbackDueAt).getTime()))
    return "callbackDue";
  // A callback-later outcome without a due time would silently drop
  // the follow-up — the form always offers one, so require it.
  if (input.outcome === "callback-later" && !input.callbackDueAt)
    return "callbackDue";
  return null;
}

/** "2m 05s" / "45s" / "1h 02m" for call durations. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "";
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(sec).padStart(2, "0")}s`;
  return `${sec}s`;
}

/** Migration 093 not applied yet (PR preview / pre-merge) — the UI
 *  shows a friendly pending note instead of an error. */
export function isMissingCallLogsTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  if (e.code === "42P01" || e.code === "PGRST205") return true;
  const msg = (e.message ?? "").toLowerCase();
  return (
    msg.includes("call_logs") &&
    (msg.includes("does not exist") ||
      msg.includes("could not find the table") ||
      msg.includes("schema cache"))
  );
}
